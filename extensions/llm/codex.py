"""Codex CLI 非交互封装（codex exec）。

- 提示词经 stdin 传入（避免 Windows 命令行长度与引号问题）
- --output-schema 强制 JSON 结构；本地再用 jsonschema 校验，失败自动重试一次
- web_search=True 时加 -c web_search="live"（exec 没有 --search 参数）
- images 走 -i（关键帧自检用）
- 每次调用的提示词、原始输出落盘到 log_dir，便于排查
"""
from __future__ import annotations

import json
import subprocess
import tempfile
import time
from pathlib import Path
from typing import Any

import jsonschema
from loguru import logger

from extensions import settings


class CodexError(RuntimeError):
    pass


def _extract_json(text: str) -> Any:
    text = text.strip()
    if text.startswith("```"):
        text = text.strip("`")
        text = text[text.find("\n") + 1:] if "\n" in text else text
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        start = min([i for i in (text.find("{"), text.find("[")) if i >= 0], default=-1)
        end = max(text.rfind("}"), text.rfind("]"))
        if start >= 0 and end > start:
            return json.loads(text[start:end + 1])
        raise


def run_json(
    prompt: str,
    schema: dict,
    *,
    images: list[str | Path] | None = None,
    web_search: bool = False,
    effort: str = "low",
    model: str | None = None,
    timeout: int = 600,
    retries: int = 1,
    log_dir: Path | None = None,
    tag: str = "codex",
) -> Any:
    """调用 codex exec 并返回通过 schema 校验的 JSON 对象。"""
    attempt = 0
    last_err = ""
    while attempt <= retries:
        full_prompt = prompt
        if last_err:
            full_prompt += (
                "\n\n上一次输出无法解析或不符合 JSON Schema，错误如下，请修正后只输出合法 JSON：\n"
                + last_err[:1500]
            )
        try:
            raw = _exec(full_prompt, schema, images, web_search, effort, model, timeout,
                        log_dir, f"{tag}_try{attempt}")
            data = _extract_json(raw)
            jsonschema.validate(data, schema)
            return data
        except (json.JSONDecodeError, jsonschema.ValidationError) as e:
            last_err = f"{type(e).__name__}: {e}"
            logger.warning(f"[codex:{tag}] 输出校验失败（第 {attempt + 1} 次）：{last_err[:300]}")
        except CodexError as e:  # 进程失败（网络抖动、服务繁忙等）：等一下原样重试一次；超时不重试
            if "超时" in str(e) or attempt >= retries:
                raise
            logger.warning(f"[codex:{tag}] 调用失败，10 秒后重试：{str(e)[:200]}")
            time.sleep(10)
        attempt += 1
    raise CodexError(f"[{tag}] JSON 解析/校验失败（已重试 {retries} 次）：{last_err[:500]}")


def run_text(prompt: str, *, web_search: bool = False, effort: str = "low",
             timeout: int = 600, log_dir: Path | None = None, tag: str = "codex") -> str:
    return _exec(prompt, None, None, web_search, effort, None, timeout, log_dir, tag)


def _exec(prompt, schema, images, web_search, effort, model, timeout, log_dir, tag) -> str:
    exe = settings.codex_bin()
    with tempfile.TemporaryDirectory(prefix="codexrun_") as tmp:
        tmp = Path(tmp)
        out_file = tmp / "last.txt"
        cmd = [exe, "exec", "--skip-git-repo-check", "--ephemeral", "-s", "read-only",
               "--color", "never", "-C", str(tmp), "-o", str(out_file),
               "-c", f'model_reasoning_effort="{effort}"']
        if model:
            cmd += ["-m", model]
        if web_search:
            cmd += ["-c", 'web_search="live"']
        if schema is not None:
            sf = tmp / "schema.json"
            sf.write_text(json.dumps(schema, ensure_ascii=False), encoding="utf-8")
            cmd += ["--output-schema", str(sf)]
        for img in images or []:
            cmd += ["-i", str(Path(img).resolve())]
        cmd += ["-"]  # 从 stdin 读提示词
        t0 = time.time()
        try:
            proc = subprocess.run(cmd, input=prompt.encode("utf-8"), capture_output=True,
                                  timeout=timeout)
        except subprocess.TimeoutExpired as e:
            raise CodexError(f"[{tag}] codex exec 超时（{timeout}s）") from e
        dt = time.time() - t0
        stderr = proc.stderr.decode("utf-8", "replace")
        result = out_file.read_text(encoding="utf-8") if out_file.exists() else ""
        if log_dir:
            log_dir = Path(log_dir)
            log_dir.mkdir(parents=True, exist_ok=True)
            (log_dir / f"{tag}.prompt.md").write_text(prompt, encoding="utf-8")
            (log_dir / f"{tag}.out.txt").write_text(result, encoding="utf-8")
            if proc.returncode != 0:
                (log_dir / f"{tag}.stderr.txt").write_text(stderr, encoding="utf-8")
        logger.info(f"[codex:{tag}] rc={proc.returncode} {dt:.1f}s web={web_search} img={len(images or [])}")
        if proc.returncode != 0 or not result.strip():
            raise CodexError(f"[{tag}] codex exec 失败 rc={proc.returncode}: {stderr[-800:]}")
        return result


def run_agent(prompt: str, cwd: Path, *, effort: str = "medium", timeout: int = 2400,
              log_dir: Path | None = None, tag: str = "agent", web_search: bool = False) -> str:
    """让 codex 在 cwd 里以 workspace-write 沙箱自主干活（写文件、跑 node），返回最后一条消息。"""
    exe = settings.codex_bin()
    cwd = Path(cwd).resolve()
    out_file = cwd / f".codex_{tag}_last.txt"
    cmd = [exe, "exec", "--skip-git-repo-check", "--ephemeral", "-s", "workspace-write",
           "--color", "never", "-C", str(cwd), "-o", str(out_file),
           "-c", f'model_reasoning_effort="{effort}"']
    if web_search:
        cmd += ["-c", 'web_search="live"']
    cmd += ["-"]
    t0 = time.time()
    try:
        proc = subprocess.run(cmd, input=prompt.encode("utf-8"), capture_output=True, timeout=timeout)
    except subprocess.TimeoutExpired as e:
        raise CodexError(f"[{tag}] codex agent 超时（{timeout}s）") from e
    stderr = proc.stderr.decode("utf-8", "replace")
    stdout = proc.stdout.decode("utf-8", "replace")
    result = out_file.read_text(encoding="utf-8") if out_file.exists() else ""
    if log_dir:
        log_dir = Path(log_dir)
        log_dir.mkdir(parents=True, exist_ok=True)
        (log_dir / f"{tag}.prompt.md").write_text(prompt, encoding="utf-8")
        (log_dir / f"{tag}.out.txt").write_text(result, encoding="utf-8")
        (log_dir / f"{tag}.transcript.txt").write_text(stdout[-200000:] + "\n---stderr---\n" + stderr[-50000:],
                                                       encoding="utf-8")
    logger.info(f"[codex:{tag}] agent rc={proc.returncode} {time.time() - t0:.0f}s")
    if proc.returncode != 0:
        raise CodexError(f"[{tag}] codex agent 失败 rc={proc.returncode}: {stderr[-800:]}")
    return result
