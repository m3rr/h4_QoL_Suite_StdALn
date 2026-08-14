"""
server.py - h4_QoL ComfyUI Server Route Handlers
Provides local same-origin REST API endpoints for model sidecar metadata and preview images.
"""

import os
import logging
from pathlib import Path
from aiohttp import web

from .local_sidecars import (
    resolve_local_sidecar,
    secure_resolve_path,
    get_supported_categories,
    ALLOWED_IMAGE_EXTENSIONS,
)

logger = logging.getLogger("h4_QoL.server")

MIME_TYPES = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
}


async def handle_info_request(request: web.Request) -> web.Response:
    """
    GET /h4_qol/info?category=loras&name=characters/foo.safetensors
    Returns normalized local model sidecar metadata and preview availability.
    """
    category = request.query.get("category", "").strip().lower()
    name = request.query.get("name", "").strip()

    if not category or not name:
        return web.json_response(
            {
                "success": False,
                "error": "Missing required query parameters 'category' and 'name'.",
                "info": None,
            },
            status=400,
        )

    # Validate category allowlist
    supported = get_supported_categories()
    if category not in supported:
        return web.json_response(
            {
                "success": False,
                "error": f"Invalid or unsupported category '{category}'.",
                "info": None,
            },
            status=400,
        )

    try:
        res = resolve_local_sidecar(category, name)
        if not res.get("success"):
            return web.json_response(res, status=400)
        return web.json_response(res)
    except Exception as e:
        logger.error(f"Error resolving sidecar info for category '{category}', name '{name}': {e}", exc_info=True)
        return web.json_response(
            {
                "success": False,
                "error": "Internal error resolving local sidecar metadata.",
                "info": None,
            },
            status=500,
        )


async def handle_preview_request(request: web.Request) -> web.Response:
    """
    GET /h4_qol/preview?category=loras&name=characters/foo.preview.png
    Serves adjacent model preview images strictly from local model root directories.
    """
    category = request.query.get("category", "").strip().lower()
    name = request.query.get("name", "").strip()

    if not category or not name:
        return web.Response(status=400, text="Missing category or name parameter.")

    ext = Path(name).suffix.lower()
    if ext not in ALLOWED_IMAGE_EXTENSIONS:
        return web.Response(status=403, text="Disallowed image file extension.")

    # Securely resolve path strictly within configured model root
    file_path, _ = secure_resolve_path(category, name)
    if file_path is None or not file_path.exists() or not file_path.is_file():
        return web.Response(status=404, text="Local preview image not found or access denied.")

    content_type = MIME_TYPES.get(ext, "application/octet-stream")
    return web.FileResponse(file_path, headers={"Content-Type": content_type})


def register_routes(prompt_server):
    """
    Registers h4_QoL server routes with ComfyUI's PromptServer instance.
    """
    if hasattr(prompt_server, "routes"):
        prompt_server.routes.get("/h4_qol/info")(handle_info_request)
        prompt_server.routes.get("/h4_qol/preview")(handle_preview_request)
        logger.info("Successfully registered h4_QoL local routes (/h4_qol/info, /h4_qol/preview).")
    else:
        logger.warning("PromptServer instance has no routes attribute. Server routes not registered.")
