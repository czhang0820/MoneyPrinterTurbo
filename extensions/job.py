"""可续跑的出片任务（界面与 CLI 共用）。

状态全部落盘在 storage/ext/<task_id>/：
  job.json         输入、分类结果、当前风格/剧本、运行状态
  storyboard.json  分镜（界面修改后保存回这里）
  timeline.json    每镜起止时间、配音、画面结果
  audio/ segments/ compose/ final.mp4 cover.png report.json logs/

缓存策略：
  配音按 (文案, 音色, 语速) 缓存；画面按 (工具, spec, 时长, 风格, 尺寸) 缓存。
  改一镜文案只重做该镜配音，但时长变化会让该镜画面重渲；换风格只重渲画面，不重做配音。
"""
from __future__ import annotations

import hashlib
import json
import random
import re
import subprocess
import threading
import time
import traceback
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from pathlib import Path

from loguru import logger

from extensions import adapter, catalog, settings
from extensions.tts import edge

PAUSE = 0.28
TAIL = 0.8
_PUNCT = "，。！？；：、,.!?;:…"
_HARD = "。！？!?；;…"


def _h(obj) -> str:
    return hashlib.md5(json.dumps(obj, ensure_ascii=False, sort_keys=True, default=str).encode()).hexdigest()[:12]


_IO_LOCK = threading.RLock()  # Windows 上读写同一文件会互相阻塞，进程内串行化


def _rj(p: Path, default=None):
    for i in range(20):
        try:
            with _IO_LOCK:
                if not p.exists():
                    return default
                return json.loads(p.read_text(encoding="utf-8"))
        except (PermissionError, json.JSONDecodeError):
            time.sleep(0.05 * (i + 1))
    return default


def _wj(p: Path, data) -> None:
    p.parent.mkdir(parents=True, exist_ok=True)
    payload = json.dumps(data, ensure_ascii=False, indent=2, default=str)
    tmp = p.with_suffix(p.suffix + f".{threading.get_ident()}.tmp")
    for i in range(20):
        try:
            with _IO_LOCK:
                tmp.write_text(payload, encoding="utf-8")
                tmp.replace(p)
            return
        except PermissionError:
            time.sleep(0.05 * (i + 1))
    raise PermissionError(f"无法写入 {p}（文件被占用）")


def clean_narration(t: str) -> str:
    return re.sub(r"[#*_`]|[\U0001F300-\U0001FAFF]", "", t or "").strip()


def mark_punct(words: list[dict], text: str) -> list[dict]:
    """把原文中紧跟在词后的标点标到词上（edge-tts 的词边界不含标点），用于字幕断行。"""
    cur = 0
    for w in words:
        i = text.find(w["text"], cur)
        if i < 0:
            continue
        j = i + len(w["text"])
        while j < len(text) and text[j] in " 　":
            j += 1
        if j < len(text) and text[j] in _PUNCT:
            w["punct"] = text[j]
        cur = j
    return words


AVATAR_D = 230  # 角色头像直径（px）


class Job:
    def __init__(self, task_id: str):
        self.id = task_id
        self.dir = settings.task_dir(task_id)
        self.lock = _IO_LOCK

    # ---------- 状态 ----------
    @property
    def state(self) -> dict:
        return _rj(self.dir / "job.json", {})

    def update(self, **kw) -> dict:
        with self.lock:
            st = self.state
            st.update(kw)
            st["updated"] = datetime.now().isoformat(timespec="seconds")
            _wj(self.dir / "job.json", st)
            return st

    @property
    def storyboard(self) -> dict | None:
        return _rj(self.dir / "storyboard.json")

    def save_storyboard(self, sb: dict) -> None:
        _wj(self.dir / "storyboard.json", sb)

    @property
    def timeline(self) -> list[dict]:
        return _rj(self.dir / "timeline.json", [])

    def _save_timeline(self, tl: list[dict]) -> None:
        _wj(self.dir / "timeline.json", tl)

    @property
    def logs(self) -> Path:
        return self.dir / "logs"

    @classmethod
    def create(cls, inp: dict, task_id: str | None = None) -> "Job":
        seed = json.dumps(inp, ensure_ascii=False)
        tid = task_id or datetime.now().strftime("%Y%m%d-%H%M%S") + "-" + hashlib.md5(seed.encode()).hexdigest()[:6]
        job = cls(tid)
        job.update(task_id=tid, created=datetime.now().isoformat(timespec="seconds"), input=inp,
                   status="new", step="", error="")
        return job

    @classmethod
    def list(cls, limit: int = 50) -> list[dict]:
        out = []
        if not settings.STORAGE.exists():
            return out
        for d in sorted(settings.STORAGE.iterdir(), reverse=True):
            if d.is_dir() and (d / "job.json").exists():
                out.append(_rj(d / "job.json"))
            if len(out) >= limit:
                break
        return out

    def style(self) -> dict:
        st = self.state
        sb = self.storyboard or {}
        return catalog.style(st.get("style") or sb.get("style") or "quote_card")

    def size(self) -> tuple[int, int]:
        return tuple(self.state.get("size") or (1080, 1920))

    # ---------- 步骤 ----------
    def run_ingest(self) -> dict:
        from extensions import ingest
        inp = self.state["input"]
        content = ingest.load(inp, self.dir / "input", log_dir=self.logs)
        self.update(content=content)
        return content

    def run_classify(self) -> dict:
        from extensions.director.classify import classify
        content = self.state.get("content") or self.run_ingest()
        res = classify(content["text"], content["kind"], log_dir=self.logs)
        st = self.state
        self.update(classify=res, genre=st.get("genre") or res["genre"], style=st.get("style") or res["style"],
                    lang=st.get("lang") or res["lang"], topic=res["topic"])
        return res

    @property
    def research(self) -> dict | None:
        return _rj(self.dir / "research.json")

    def needs_research(self) -> bool:
        return bool(catalog.playbook(self.state.get("genre") or "knowledge_card").get("needs_research"))

    def run_research(self) -> dict:
        from extensions.director.research import research
        st = self.state
        content = st.get("content") or {}
        topic = st.get("topic") or content.get("text", "")
        res = research(topic, content.get("text", "") if content.get("kind") != "text" else "",
                       st.get("lang", "zh"), log_dir=self.logs)
        _wj(self.dir / "research.json", res)
        self.update(research_facts=len(res["facts"]), research_sources=len(res["sources"]))
        return res

    def run_storyboard(self) -> dict:
        from extensions import library
        from extensions.director import research as rmod
        from extensions.director import storyboard as sbm
        st = self.state
        material, res, src = self._material()
        examples = library.pick_examples(st["genre"], k=2)
        sb = sbm.generate(material, st["genre"], st.get("style"), st.get("lang", "zh"), log_dir=self.logs,
                          examples=examples, research=rmod.for_prompt(res) if res else None,
                          cast=st.get("cast") or None, source=src, duration=st.get("duration_target") or None)
        if res:
            sb = rmod.ensure_source_card(sb, res, st.get("lang", "zh"))
        self.save_storyboard(sb)
        self.update(title=sb.get("title"))
        return sb

    def build_audio(self) -> list[dict]:
        """逐镜配音（带缓存）+ 拼接 voice.wav，生成 timeline.json。"""
        sb = self.storyboard
        st = self.state
        lang = st.get("lang") or sb.get("lang", "zh")
        pb = catalog.playbook(st.get("genre") or sb["genre"])
        rate = st.get("rate") or pb.get("speech", {}).get("rate", "+0%")
        voice = st.get("voice")
        adir = self.dir / "audio"
        adir.mkdir(exist_ok=True)
        old = {t["id"]: t for t in self.timeline}
        timeline, words, parts, t = [], [], [], 0.0
        segs = sb["segments"]
        cast = st.get("cast")
        for i, seg in enumerate(segs):
            text = clean_narration(seg["narration"])
            seg_voice, seg_rate = voice, rate
            if cast and seg.get("speaker"):  # 角色台词：用角色自己的音色
                from extensions.characters import rig as chr_rig
                cv, cr = chr_rig.voice_for(cast, seg["speaker"], lang)
                seg_voice, seg_rate = cv or voice, cr or rate
            key = _h([text, seg_voice, seg_rate, lang])
            mp3 = adir / f"{seg['id']}_{key}.mp3"
            meta_f = mp3.with_suffix(".words.json")
            if not text.strip():  # 不配音的镜头（来源卡、纯画面停顿）：按 duration_hint 留静音
                sil = round(max(2.0, float(seg.get("duration_hint") or 3)), 2)
                mp3 = adir / f"{seg['id']}_silence_{sil}.wav"
                if not mp3.exists():
                    subprocess.run([settings.ffmpeg(), "-y", "-loglevel", "error", "-f", "lavfi", "-i",
                                    "anullsrc=r=48000:cl=mono", "-t", f"{sil}", str(mp3)], check=True)
                r = {"audio": str(mp3), "duration": sil, "words": [], "voice": ""}
            elif mp3.exists() and meta_f.exists():
                r = _rj(meta_f)
            else:
                r = edge.synthesize(text, mp3, lang=lang, voice=seg_voice, rate=seg_rate)
            last = i == len(segs) - 1
            dur = round(max(1.5, r["duration"] + (TAIL if last else PAUSE)), 3)
            padded = adir / f"{seg['id']}_{key}_{dur}.wav"
            if not padded.exists():
                subprocess.run([settings.ffmpeg(), "-y", "-loglevel", "error", "-i", r["audio"],
                                "-af", f"apad=whole_dur={dur}", "-t", f"{dur}", "-ar", "48000", "-ac", "1",
                                str(padded)], check=True)
            parts.append(padded)
            item = {"id": seg["id"], "start": round(t, 3), "duration": dur, "tts": r["duration"],
                    "voice": r["voice"], "audio": r["audio"], "speaker": seg.get("speaker") or ""}
            if seg["id"] in old and old[seg["id"]].get("visual"):
                item["visual"] = old[seg["id"]]["visual"]
            timeline.append(item)
            for w in mark_punct([dict(w) for w in r["words"]], text):
                words.append({**w, "start": round(t + w["start"], 3), "end": round(t + w["end"], 3),
                              "seg": seg["id"]})
            t += dur
        lst = adir / "concat.txt"
        lst.write_text("".join(f"file '{p.as_posix()}'\n" for p in parts), encoding="utf-8")
        subprocess.run([settings.ffmpeg(), "-y", "-loglevel", "error", "-f", "concat", "-safe", "0",
                        "-i", str(lst), "-c", "copy", str(adir / "voice.wav")], check=True)
        _wj(adir / "words.json", words)
        self._save_timeline(timeline)
        self.update(duration=round(t, 3))
        return timeline

    def _seg_duration(self, i: int, timeline: list[dict]) -> float:
        tr = float(self.style().get("transition", {}).get("duration", 0.35))
        last = i == len(timeline) - 1
        return round(timeline[i]["duration"] + (0 if last else tr), 2)

    def render_segment(self, i: int, force: bool = False, quality: str = "standard") -> dict:
        from extensions.visuals import render_visual
        sb = self.storyboard
        tl = self.timeline or self.build_audio()
        seg = sb["segments"][i]
        dur = self._seg_duration(i, tl)
        style = self.style()
        cast = self.state.get("cast")
        speaker = seg.get("speaker") or ""
        if cast:
            from extensions.characters import rig as chr_rig
            if speaker not in chr_rig.load(cast)["characters"]:
                speaker = ""
        words = []
        if cast and speaker:  # 本镜台词的逐字时间（相对镜头开始），用于对口型
            t0 = tl[i]["start"]
            words = [(round(w["start"] - t0, 3), round(w["end"] - t0, 3))
                     for w in _rj(self.dir / "audio" / "words.json", []) if w.get("seg") == seg["id"]]
        key = _h([seg.get("visual_tool"), seg.get("visual_spec"), seg.get("on_screen_text"), dur, style,
                  self.size(), quality] + ([cast, speaker, tl[i].get("audio"), AVATAR_D] if cast else []))
        cur = tl[i].get("visual") or {}
        if not force and cur.get("key") == key and Path(cur.get("video", "")).exists():
            return cur
        out_dir = self.dir / "segments" / seg["id"] / key
        content = self.state.get("content") or {}
        ctx = {"size": self.size(), "quality": quality, "task_id": self.id, "log_dir": self.logs,
               "source_video": (content.get("meta") or {}).get("path") if content.get("kind") == "video" else None,
               "lang": self.state.get("lang", "zh"), "cast": cast, "speaker": speaker, "words": words,
               "narration": seg.get("narration", ""), "on_screen_text": seg.get("on_screen_text", "")}
        rseg = seg
        if cast and speaker and seg.get("visual_tool") not in ("duo", "solo"):  # 给右下角头像让出内容区底部
            rseg = {**seg, "visual_spec": {**(seg.get("visual_spec") or {}), "_reserve_bottom": AVATAR_D - 10}}
        vis = render_visual(rseg, dur, style, out_dir, ctx)
        if cast and speaker and vis["tool"] not in ("duo", "solo"):  # 其他画面：右下角叠说话人的头像
            from extensions.characters import rig as chr_rig
            av = out_dir / "with_avatar.mp4"
            chr_rig.overlay_avatar(cast, Path(vis["video"]), av, dur, speaker, words, self.size(), diameter=AVATAR_D,
                                   pos=(self.size()[0] - AVATAR_D - 36, int(self.size()[1] * float(
                                       (style.get("captions") or {}).get("position_pct", 79)) / 100) - AVATAR_D - 80),
                                   ring=style.get("palette", {}).get("card", "#ffffff"))
            vis["video"], vis["avatar"] = str(av), speaker
        vis["key"] = key
        with self.lock:
            tl = self.timeline
            tl[i]["visual"] = vis
            self._save_timeline(tl)
        return vis

    def render_all(self, workers: int = 4, quality: str = "standard", progress=None) -> list[dict]:
        tl = self.timeline or self.build_audio()
        done = [0]

        def one(i):
            v = self.render_segment(i, quality=quality)
            done[0] += 1
            if progress:
                progress(done[0], len(tl))
            return v

        with ThreadPoolExecutor(max_workers=workers) as ex:
            return list(ex.map(one, range(len(tl))))

    def compose(self, quality: str = "standard") -> dict:
        from extensions.pipeline_checks import spec_check
        from renderers.hyperframes import hf
        t0 = time.time()
        sb, tl, style = self.storyboard, self.timeline, self.style()
        total = self.state["duration"]
        W, H = self.size()
        words = _rj(self.dir / "audio" / "words.json", [])
        bgm_choice = self.state.get("bgm")
        bgms = adapter.bgm_files()
        if bgm_choice == "none":
            bgm = None
        elif bgm_choice and Path(bgm_choice).exists():
            bgm = Path(bgm_choice)
        else:
            bgm = random.Random(self.id).choice(bgms) if bgms else None
        mix = hf.mix_audio(self.dir / "audio" / "voice.wav", bgm, self.dir / "audio" / "mix.m4a", total,
                           bgm_db=float(style.get("bgm", {}).get("volume_db", -22)))
        shots = [{"video": t["visual"]["video"], "start": t["start"], "duration": t["duration"]} for t in tl]
        final = self.dir / "final.mp4"
        hf.compose(shots, mix, words, style, total, self.dir / "compose", final, W=W, H=H, quality=quality)
        loud = hf.fix_final_loudness(final)
        spec = spec_check(final, W, H, total)
        hf.first_frame(final, self.dir / "cover.png", at=min(1.2, total / 2))
        report = {
            "task_id": self.id, "title": sb.get("title"), "genre": sb.get("genre"), "style": style["id"],
            "duration": total, "bgm": str(bgm) if bgm else None, "loudness": loud, "spec": spec,
            "segments": [{"id": t["id"], "start": t["start"], "duration": t["duration"],
                          "tool": t["visual"]["tool"], "requested_tool": t["visual"]["requested_tool"],
                          "errors": t["visual"]["errors"]} for t in tl],
            "final": str(final), "compose_s": round(time.time() - t0, 1),
            "finished": datetime.now().isoformat(timespec="seconds"),
        }
        _wj(self.dir / "report.json", report)
        hist = self.state.get("history", [])
        hist.append({"style": style["id"], "final": str(final), "at": report["finished"]})
        self.update(final=str(final), history=hist[-20:])
        return report

    # ---------- 后台执行 ----------
    # ---------- 图文 ----------
    @property
    def carousel(self) -> dict | None:
        return _rj(self.dir / "carousel.json")

    def save_carousel(self, c: dict) -> None:
        _wj(self.dir / "carousel.json", c)

    def carousel_opts(self) -> tuple[str, str]:
        """(体裁 article|gallery, 尺寸 3:4|9:16)。"""
        st = self.state
        kind = st.get("carousel_kind") or "article"
        return kind, st.get("carousel_size") or ("3:4" if kind == "article" else "9:16")

    def _material(self) -> tuple[str, dict | None, str | None]:
        """写稿用的（素材文本, 查证结果, 上传视频说明）；需要查证的剧本先查证。"""
        from extensions import source_video
        st = self.state
        content = st.get("content") or {}
        topic = st.get("topic") or content.get("text", "")
        material = topic
        if content.get("kind") in ("url", "video", "file") and content.get("text"):
            material = f"{topic}\n\n参考素材（摘录）：\n{content['text'][:5000]}"
        res = None
        if self.needs_research():
            res = self.research or self.run_research()
            if not res["facts"]:
                raise RuntimeError("查证没有找到任何有出处的事实，已停止写稿（见 research.json 的 summary/unknowns）")
        src = source_video.load(self)
        return material, res, source_video.for_prompt(src, st.get("lang", "zh")) if src else None

    def run_carousel_write(self) -> dict:
        from extensions.carousel import writer
        from extensions.director import research as rmod
        st = self.state
        material, res, src = self._material()
        kind, _ = self.carousel_opts()
        c = writer.generate(material, kind, self.style()["id"], st.get("lang", "zh"), st.get("genre"),
                            log_dir=self.logs, research=rmod.for_prompt(res) if res else None, source=src)
        if res and not c.get("sources"):
            c["sources"] = [{"title": s["title"], "url": s["url"], "published": s.get("published", "")}
                            for s in res["sources"][:5]]
        self.save_carousel(c)
        self.update(title=st.get("title") or c.get("title"), carousel_title=c.get("title"))
        return c

    def render_carousel(self, progress=None) -> dict:
        """配图 + 排版出图 + 打包 zip。配图有缓存，只改文字时很快。"""
        import zipfile
        from extensions import source_video
        from extensions.carousel import images, render, writer
        c = self.carousel or self.run_carousel_write()
        kind, size = self.carousel_opts()
        if c.get("kind") != kind:  # 换了体裁：重写稿子
            c = self.run_carousel_write()
        st = self.state
        c["words"] = writer.count_words(writer.text_of(c), c.get("lang", "zh"))
        c["read_min"] = writer.read_minutes(c["words"], c.get("lang", "zh"))
        style = self.style()
        ctx = {"task_id": self.id, "log_dir": self.logs, "source_video": source_video.load(self)}
        r = images.fetch_all(c, style, self.dir / "carousel" / "img", "1:1" if kind == "article" else size, ctx,
                             progress=progress)
        self.save_carousel(c)
        files = render.render(c, style, self.dir / "carousel", size)
        zf = self.dir / "carousel" / f"{self.id}_图文.zip"
        with zipfile.ZipFile(zf, "w", zipfile.ZIP_STORED) as z:
            for f in files:
                z.write(f, f.name)
        info = {"kind": kind, "size": size, "style": style["id"], "pages": len(files), "files": [str(f) for f in files],
                "zip": str(zf), "images_failed": r["failed"], "words": c["words"], "read_min": c["read_min"],
                "at": datetime.now().isoformat(timespec="seconds")}
        self.update(carousel=info, title=st.get("title") or c.get("title"))
        return info

    def run_steps(self, steps: list[str], **kw) -> None:
        """在当前线程顺序执行步骤并把进度写进 job.json（界面轮询显示）。"""
        names = {"ingest": "读取输入", "classify": "判断类型", "research": "联网查证", "storyboard": "写分镜", "audio": "配音",
                 "visuals": "渲染画面", "compose": "合成成片",
                 "qa_keyframes": "关键帧自检", "qa_final": "成片质检", "publish": "整理发布草稿",
                 "carousel_write": "写图文稿", "carousel": "图文配图出图", "carousel_publish": "整理图文发布草稿",
                 "carousel_video": "图文转视频", "revise_storyboard": "按意见改分镜", "revise_carousel": "按意见改图文稿"}
        try:
            stage_on = kw.get("stage_on") or {}
            from extensions.kidsong import jobrun as kid
            names.update(kid.STEP_NAMES)
            for s in steps:
                extra = {"stage": stage_on[s]} if s in stage_on else {}
                self.update(status="running", step=names.get(s, s), error="", progress=0, **extra)
                if s.startswith("kid_"):  # 儿歌动画
                    kid.run(self, s, **kw)
                elif s == "ingest":
                    self.run_ingest()
                elif s == "classify":
                    self.run_classify()
                elif s == "research":
                    self.run_research()
                elif s == "storyboard":
                    self.run_storyboard()
                elif s == "audio":
                    self.build_audio()
                elif s == "visuals":
                    self.render_all(quality=kw.get("quality", "standard"),
                                    progress=lambda d, n: self.update(progress=round(d / n, 2)))
                elif s.startswith("segment:"):
                    self.render_segment(int(s.split(":")[1]), force=True)
                elif s == "compose":
                    self.compose(quality=kw.get("quality", "standard"))
                elif s == "qa_keyframes":
                    from extensions.qa import keyframes
                    keyframes.run(self, rounds=int(kw.get("qa_rounds", 1)))
                elif s == "qa_final":
                    from extensions.qa import final as qa_final
                    qa_final.run(self)
                elif s in ("revise_storyboard", "revise_carousel"):
                    from extensions.studio import revise
                    (revise.storyboard if s == "revise_storyboard" else revise.carousel)(self, kw.get("feedback", ""))
                elif s == "carousel_write":
                    self.run_carousel_write()
                elif s == "carousel":
                    self.render_carousel(progress=lambda d, n: self.update(progress=round(d / max(n, 1), 2)))
                elif s == "carousel_video":
                    from extensions.carousel import video as cvideo
                    cvideo.make(self, quality=kw.get("quality", "standard"))
                elif s == "carousel_publish":
                    try:
                        from extensions.carousel import publish as cpub
                        cpub.make(self)
                        self.update(carousel_publish_error="")
                    except Exception as e:  # noqa: BLE001
                        logger.warning(f"[job {self.id}] 图文发布草稿失败：{e}")
                        self.update(carousel_publish_error=f"{type(e).__name__}: {e}"[:300])
                elif s == "publish":  # 发布草稿失败不影响成片：记下错误继续
                    try:
                        from extensions import publish
                        publish.make(self)
                        self.update(publish_error="")
                    except Exception as e:  # noqa: BLE001
                        logger.warning(f"[job {self.id}] 发布草稿失败：{e}")
                        self.update(publish_error=f"{type(e).__name__}: {e}"[:300])
            done = dict(status="done", step="", progress=1)
            if kw.get("stage_after"):  # 内容流水线：成功后自动进入下一阶段
                done["stage"] = kw["stage_after"]
            self.update(**done)
        except Exception as e:
            logger.error(f"[job {self.id}] {e}\n{traceback.format_exc()}")
            self.update(status="error", error=f"{type(e).__name__}: {e}")

    def start(self, steps: list[str], **kw) -> threading.Thread:
        if self.state.get("status") == "running" and _RUNNING.get(self.id, None) and _RUNNING[self.id].is_alive():
            raise RuntimeError("任务正在运行中")
        th = threading.Thread(target=self.run_steps, args=(steps,), kwargs=kw, daemon=True)
        _RUNNING[self.id] = th
        th.start()
        return th


_RUNNING: dict[str, threading.Thread] = {}


def is_running(task_id: str) -> bool:
    th = _RUNNING.get(task_id)
    return bool(th and th.is_alive())
