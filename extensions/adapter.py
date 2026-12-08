"""对 MoneyPrinterTurbo 原项目代码的唯一调用入口。

扩展的其他模块不得直接 import app.*，统一经过这里，便于原项目升级时只改一处。
"""
from __future__ import annotations

from pathlib import Path

from loguru import logger

from extensions import settings

MPT_ROOT = settings.ROOT


_APP_LOCK = __import__("threading").Lock()


def ensure_app_package() -> None:
    """确保 sys.modules["app"] 是原项目的 app 包（而不是 extensions/ui/app.py 等同名模块）。

    不改 sys.path 的顺序：别的线程可能正在 import，删改列表会让它跳过条目。
    """
    import importlib.util
    import sys
    with _APP_LOCK:
        mod = sys.modules.get("app")
        pkg_dir = MPT_ROOT / "app"
        if mod is not None and Path(getattr(mod, "__file__", "") or "").parent == pkg_dir:
            return
        if mod is not None:  # 误导入了同名模块
            del sys.modules["app"]
        spec = importlib.util.spec_from_file_location("app", pkg_dir / "__init__.py",
                                                      submodule_search_locations=[str(pkg_dir)])
        pkg = importlib.util.module_from_spec(spec)
        sys.modules["app"] = pkg
        spec.loader.exec_module(pkg)


def _config():
    import sys
    if str(MPT_ROOT) not in sys.path:
        sys.path.append(str(MPT_ROOT))
    ensure_app_package()
    from app.config import config  # 延迟导入：首次导入会加载/生成 config.toml
    return config


# ---------- 素材（Pexels / Pixabay / Coverr） ----------

def stock_providers() -> list[str]:
    """返回已配置 key 的素材源，按优先级排序。"""
    app_cfg = _config().app
    out = []
    for name, key in (("pexels", "pexels_api_keys"), ("pixabay", "pixabay_api_keys"),
                      ("coverr", "coverr_api_keys")):
        v = app_cfg.get(key)
        if (isinstance(v, list) and any(str(x).strip() for x in v)) or (isinstance(v, str) and v.strip()):
            out.append(name)
    return out


def search_stock(term: str, min_duration: int = 3, aspect: str = "9:16",
                 provider: str | None = None) -> list[dict]:
    from app.models.schema import VideoAspect
    from app.services import material

    providers = [provider] if provider else stock_providers()
    va = VideoAspect(aspect)
    for p in providers:
        fn = {"pexels": material.search_videos_pexels, "pixabay": material.search_videos_pixabay,
              "coverr": material.search_videos_coverr}.get(p)
        if not fn:
            continue
        try:
            items = fn(term, min_duration, va) or []
        except Exception as e:  # 单个素材源失败不影响其他源
            logger.warning(f"[adapter] {p} 搜索失败：{e}")
            continue
        if items:
            return [{"provider": p, "url": i.url, "duration": float(i.duration or 0)} for i in items]
    return []


def download_stock(url: str, save_dir: Path) -> str:
    from app.services import material
    return material.save_video(url, str(save_dir))


# ---------- 图库照片（图文配图；原项目只搜视频，这里用同一组 key 直接调图片接口） ----------

def photo_providers() -> list[str]:
    return [p for p in stock_providers() if p in ("pexels", "pixabay")]


def search_photos(term: str, orientation: str = "vertical", limit: int = 6) -> list[dict]:
    """返回 [{provider, url, width, height, page}]，按素材源优先级，取到即止。"""
    import requests
    from app.services import material
    cfg = _config()
    for p in photo_providers():
        try:
            key = material.get_api_key(f"{p}_api_keys")
            if p == "pexels":
                r = requests.get("https://api.pexels.com/v1/search", headers={"Authorization": key},
                                 params={"query": term, "orientation": "portrait" if orientation == "vertical" else orientation,
                                         "per_page": limit}, proxies=cfg.proxy, timeout=(20, 40))
                r.raise_for_status()
                items = [{"provider": p, "url": i["src"].get("large2x") or i["src"]["original"], "width": i["width"],
                          "height": i["height"], "page": i.get("url", "")} for i in r.json().get("photos", [])]
            else:
                r = requests.get("https://pixabay.com/api/", params={
                    "key": key, "q": term, "image_type": "photo", "orientation": orientation, "per_page": max(3, limit),
                    "safesearch": "true"}, proxies=cfg.proxy, timeout=(20, 40))
                r.raise_for_status()
                items = [{"provider": p, "url": i.get("largeImageURL") or i["webformatURL"], "width": i["imageWidth"],
                          "height": i["imageHeight"], "page": i.get("pageURL", "")} for i in r.json().get("hits", [])]
        except Exception as e:  # noqa: BLE001
            logger.warning(f"[adapter] {p} 图片搜索失败：{e}")
            continue
        if items:
            return items[:limit]
    return []


# ---------- 资源 ----------

def bgm_files() -> list[Path]:
    return sorted((MPT_ROOT / "resource" / "songs").glob("*.mp3"))


def font_file(name: str) -> Path | None:
    p = MPT_ROOT / "resource" / "fonts" / name
    return p if p.exists() else None
