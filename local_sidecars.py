"""
local_sidecars.py - h4_QoL Local Sidecar Resolver for ComfyUI
Provides secure, 100% local filesystem lookup, metadata parsing, and normalization
for model sidecar files (.preview.png, .civitai.info, .json, .txt, etc.).
"""

import os
import re
import json
import logging
from pathlib import Path
from typing import Dict, List, Optional, Tuple, Any

logger = logging.getLogger("h4_QoL.local_sidecars")

# Supported preview image candidates in strict priority order
PREVIEW_IMAGE_CANDIDATES = [
    "{stem}.preview.png",
    "{stem}.preview.jpg",
    "{stem}.preview.jpeg",
    "{stem}.preview.webp",
    "{stem}.png",
    "{stem}.jpg",
    "{stem}.jpeg",
    "{stem}.webp",
]

# Supported metadata sidecar candidates in strict priority order
METADATA_CANDIDATES = [
    "{stem}.civitai.info",
    "{stem}.json",
    "{stem}.txt",
]

ALLOWED_IMAGE_EXTENSIONS = {".png", ".jpg", ".jpeg", ".webp"}

KNOWN_CATEGORIES = {
    "checkpoints",
    "loras",
    "vae",
    "clip",
    "unet",
    "controlnet",
    "diffusers",
    "style_models",
    "hypernetworks",
    "upscale_models",
    "embeddings",
    "gligen",
    "configs",
}


def _get_folder_paths_module():
    """Import ComfyUI folder_paths module safely."""
    try:
        import folder_paths  # type: ignore
        return folder_paths
    except ImportError:
        return None


def get_supported_categories() -> set:
    """Return set of supported category names."""
    fp = _get_folder_paths_module()
    if fp and hasattr(fp, "folder_names_and_paths"):
        return set(fp.folder_names_and_paths.keys()) | KNOWN_CATEGORIES
    return KNOWN_CATEGORIES


def get_category_root_dirs(category: str) -> List[Path]:
    """Get all configured root directories for a category."""
    fp = _get_folder_paths_module()
    roots: List[Path] = []
    if fp and hasattr(fp, "get_folder_paths"):
        try:
            paths = fp.get_folder_paths(category)
            if paths:
                for p in paths:
                    roots.append(Path(p).resolve())
        except Exception:
            pass

    if not roots and fp and hasattr(fp, "folder_names_and_paths") and category in fp.folder_names_and_paths:
        try:
            entry = fp.folder_names_and_paths[category]
            # entry is tuple (paths_list, supported_extensions)
            if isinstance(entry, tuple) and len(entry) > 0:
                for p in entry[0]:
                    roots.append(Path(p).resolve())
        except Exception:
            pass

    return roots


def sanitize_relative_path(relative_name: str) -> Optional[Path]:
    """
    Validates and normalizes relative path.
    Rejects path traversal, drive letters, leading slashes, and '..' components.
    Returns normalized relative PurePath or None if invalid.
    """
    if not relative_name or not isinstance(relative_name, str):
        return None

    # Replace backslashes with forward slashes for uniform parsing
    clean_str = relative_name.strip().replace("\\", "/")

    # Reject absolute paths or drive letters (e.g. C:/ or /foo)
    if clean_str.startswith("/") or re.match(r"^[a-zA-Z]:", clean_str):
        return None

    parts = [p for p in clean_str.split("/") if p]
    for part in parts:
        if part == "..":
            return None  # Path traversal attempt

    if not parts:
        return None

    return Path(*parts)


def secure_resolve_path(category: str, relative_name: str) -> Tuple[Optional[Path], Optional[Path]]:
    """
    Resolves relative_name safely beneath category root directories.
    Returns tuple: (absolute_file_path, matching_root_dir) or (None, None) if disallowed or not found.
    """
    rel_path = sanitize_relative_path(relative_name)
    if rel_path is None:
        return None, None

    category_clean = category.strip().lower()
    valid_categories = get_supported_categories()
    if category_clean not in valid_categories:
        return None, None

    roots = get_category_root_dirs(category_clean)
    if not roots:
        return None, None

    for root in roots:
        try:
            # Construct candidate path
            candidate = (root / rel_path).resolve()
            # Strict containment check using commonpath
            if os.path.commonpath([str(candidate), str(root)]) == str(root):
                if candidate.exists() and candidate.is_file():
                    return candidate, root
        except Exception as e:
            logger.debug(f"Error checking candidate path: {e}")
            continue

    # Also check if ComfyUI folder_paths can locate it
    fp = _get_folder_paths_module()
    if fp and hasattr(fp, "get_full_path"):
        try:
            full_str = fp.get_full_path(category_clean, relative_name)
            if full_str:
                candidate = Path(full_str).resolve()
                for root in roots:
                    if os.path.commonpath([str(candidate), str(root)]) == str(root):
                        if candidate.exists() and candidate.is_file():
                            return candidate, root
        except Exception:
            pass

    return None, None


def find_adjacent_sidecars(category: str, relative_name: str) -> Dict[str, Any]:
    """
    Locates adjacent preview images and metadata files for a given model relative path.
    """
    rel_path = sanitize_relative_path(relative_name)
    if rel_path is None:
        return {"preview_path": None, "metadata_path": None, "root": None, "model_stem": None}

    category_clean = category.strip().lower()
    roots = get_category_root_dirs(category_clean)
    if not roots:
        return {"preview_path": None, "metadata_path": None, "root": None, "model_stem": None}

    # Determine parent dir and file stem relative to category root
    parent_rel = rel_path.parent
    # Stem of model without extension (e.g. foo.safetensors -> foo)
    model_stem = rel_path.stem

    found_preview: Optional[Path] = None
    found_preview_rel_name: Optional[str] = None
    found_metadata: Optional[Path] = None
    matched_root: Optional[Path] = None

    for root in roots:
        base_dir = root / parent_rel
        if not base_dir.exists() or not base_dir.is_dir():
            continue

        # Check preview candidates
        if not found_preview:
            for pattern in PREVIEW_IMAGE_CANDIDATES:
                candidate_name = pattern.format(stem=model_stem)
                candidate_path = (base_dir / candidate_name).resolve()
                try:
                    if os.path.commonpath([str(candidate_path), str(root)]) == str(root):
                        if candidate_path.exists() and candidate_path.is_file():
                            found_preview = candidate_path
                            matched_root = root
                            rel_preview_path = parent_rel / candidate_name if str(parent_rel) != "." else Path(candidate_name)
                            found_preview_rel_name = rel_preview_path.as_posix()
                            break
                except Exception:
                    continue

        # Check metadata candidates
        if not found_metadata:
            for pattern in METADATA_CANDIDATES:
                candidate_name = pattern.format(stem=model_stem)
                candidate_path = (base_dir / candidate_name).resolve()
                try:
                    if os.path.commonpath([str(candidate_path), str(root)]) == str(root):
                        if candidate_path.exists() and candidate_path.is_file():
                            found_metadata = candidate_path
                            if not matched_root:
                                matched_root = root
                            break
                except Exception:
                    continue

        if found_preview and found_metadata:
            break

    return {
        "preview_path": found_preview,
        "preview_rel_name": found_preview_rel_name,
        "metadata_path": found_metadata,
        "root": matched_root,
        "model_stem": model_stem,
    }


def clean_html(raw_html: str) -> str:
    """Remove HTML tags safely while preserving readable linebreaks and text content."""
    if not raw_html or not isinstance(raw_html, str):
        return ""

    # Replace <br>, <p>, <div> tags with linebreaks
    text = re.sub(r"<br\s*/?>", "\n", raw_html, flags=re.IGNORECASE)
    text = re.sub(r"</?(p|div|li|h[1-6])>", "\n", text, flags=re.IGNORECASE)
    # Strip remaining HTML tags
    text = re.sub(r"<[^>]+>", "", text)
    # Decode HTML entities manually for basic ones
    text = text.replace("&nbsp;", " ").replace("&amp;", "&").replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", '"')
    # Collapse excess empty lines
    lines = [line.strip() for line in text.splitlines()]
    return "\n".join([l for l in lines if l])


def extract_trigger_words(data_source: Any) -> List[str]:
    """Conservatively extract and normalize trigger/trained words array."""
    words: List[str] = []

    def _process_str(s: str):
        parts = re.split(r"[\n,]+", s)
        for part in parts:
            p = part.strip()
            if p:
                words.append(p)

    if isinstance(data_source, list):
        for item in data_source:
            if isinstance(item, str):
                _process_str(item)
            elif isinstance(item, dict):
                w = item.get("name") or item.get("word") or item.get("label")
                if w and isinstance(w, str):
                    _process_str(w)
    elif isinstance(data_source, str):
        _process_str(data_source)

    # Clean, filter empty strings, and deduplicate preserving order
    seen = set()
    cleaned = []
    for w in words:
        w_clean = re.sub(r"\s+", " ", w).strip()
        if w_clean and w_clean.lower() not in seen:
            seen.add(w_clean.lower())
            cleaned.append(w_clean)

    return cleaned


def parse_json_metadata(file_path: Path, filename: str, fallback_type: str) -> Dict[str, Any]:
    """Parse .civitai.info or .json metadata safely."""
    try:
        with open(file_path, "r", encoding="utf-8-sig", errors="replace") as f:
            content = f.read()

        data = json.loads(content)
        if not isinstance(data, dict):
            return {}

        # Name resolution
        name = data.get("name") or data.get("model", {}).get("name") or Path(filename).stem

        # Type resolution
        model_type = data.get("type") or data.get("model", {}).get("type") or fallback_type.upper()

        # Version resolution
        version = None
        if isinstance(data.get("modelVersionName"), str):
            version = data.get("modelVersionName")
        elif isinstance(data.get("version"), dict) and "name" in data["version"]:
            version = data["version"]["name"]
        elif isinstance(data.get("version"), str):
            version = data["version"]

        # Base Model resolution
        base_model = data.get("baseModel") or data.get("model", {}).get("baseModel") or data.get("baseModelName")

        # Description
        raw_desc = data.get("description") or data.get("model", {}).get("description") or data.get("notes") or ""
        description = clean_html(str(raw_desc)) if raw_desc else None

        # Trigger Words
        raw_triggers = (
            data.get("trainedWords")
            or data.get("triggerWords")
            or data.get("words")
            or data.get("triggers")
            or data.get("stats", {}).get("trainedWords")
        )
        trigger_words = extract_trigger_words(raw_triggers)

        # Tags
        raw_tags = data.get("tags") or data.get("model", {}).get("tags")
        tags = []
        if isinstance(raw_tags, list):
            for t in raw_tags:
                if isinstance(t, str):
                    tags.append(t.strip())
                elif isinstance(t, dict) and "name" in t:
                    tags.append(str(t["name"]).strip())

        return {
            "name": str(name) if name else Path(filename).stem,
            "type": str(model_type).upper() if model_type else fallback_type.upper(),
            "version": str(version) if version else None,
            "baseModel": str(base_model) if base_model else None,
            "description": description if description else None,
            "triggerWords": trigger_words,
            "tags": tags[:15],  # Limit tags count
        }
    except Exception as e:
        logger.warning(f"Failed to parse JSON metadata file {file_path}: {e}")
        return {}


def parse_txt_metadata(file_path: Path, filename: str, fallback_type: str) -> Dict[str, Any]:
    """Parse .txt notes sidecar safely and extract trigger words if formatted."""
    try:
        with open(file_path, "r", encoding="utf-8", errors="replace") as f:
            text = f.read().strip()

        if not text:
            return {}

        trigger_words: List[str] = []
        # Check for trigger word header patterns
        trigger_patterns = [
            r"(?:trigger\s*words?|triggers?|trained\s*words?):\s*([^\n]+)",
            r"(?:activation\s*tags?):\s*([^\n]+)",
        ]

        for pat in trigger_patterns:
            match = re.search(pat, text, re.IGNORECASE)
            if match:
                found_str = match.group(1)
                trigger_words.extend(extract_trigger_words(found_str))

        clean_desc = clean_html(text)

        return {
            "name": Path(filename).stem,
            "type": fallback_type.upper(),
            "version": None,
            "baseModel": None,
            "description": clean_desc if clean_desc else None,
            "triggerWords": trigger_words,
            "tags": [],
        }
    except Exception as e:
        logger.warning(f"Failed to parse TXT metadata file {file_path}: {e}")
        return {}


def resolve_local_sidecar(category: str, relative_name: str) -> Dict[str, Any]:
    """
    Main entry point for local sidecar resolution.
    Returns normalized dictionary adhering strictly to product contract schema.
    """
    category_clean = category.strip().lower()
    rel_path = sanitize_relative_path(relative_name)

    if not rel_path:
        return {
            "success": False,
            "error": "Invalid or disallowed path format.",
            "info": None,
        }

    filename = rel_path.name
    fallback_type = category_clean.rstrip("s").upper()  # loras -> LORA, checkpoints -> CHECKPOINT

    sidecars = find_adjacent_sidecars(category_clean, relative_name)

    preview_path = sidecars.get("preview_path")
    preview_rel_name = sidecars.get("preview_rel_name")
    metadata_path = sidecars.get("metadata_path")

    preview_url = None
    preview_available = False
    if preview_path and preview_rel_name:
        preview_available = True
        # Build relative same-origin preview route URL
        preview_url = f"/h4_qol/preview?category={category_clean}&name={preview_rel_name}"

    meta_source = None
    meta_data: Dict[str, Any] = {}

    if metadata_path:
        meta_source = metadata_path.name
        ext = metadata_path.suffix.lower()
        if ext in (".info", ".json"):
            meta_data = parse_json_metadata(metadata_path, filename, fallback_type)
        elif ext == ".txt":
            meta_data = parse_txt_metadata(metadata_path, filename, fallback_type)

    normalized_info = {
        "filename": filename,
        "name": meta_data.get("name") or Path(filename).stem,
        "type": meta_data.get("type") or fallback_type,
        "version": meta_data.get("version"),
        "baseModel": meta_data.get("baseModel"),
        "description": meta_data.get("description"),
        "triggerWords": meta_data.get("triggerWords") or [],
        "tags": meta_data.get("tags") or [],
        "preview": {
            "available": preview_available,
            "url": preview_url,
        },
        "metadataSource": meta_source,
    }

    return {
        "success": True,
        "info": normalized_info,
    }
