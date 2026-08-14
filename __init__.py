"""
__init__.py - h4_QoL Custom Node Initialization for ComfyUI
Registers server routes and exposes frontend web extensions for local model sidecar tooltips.
"""

import logging

logger = logging.getLogger("h4_QoL")

# Expose web directory for ComfyUI frontend web extensions
WEB_DIRECTORY = "./web"

# No custom node classes needed since this is a frontend/server quality-of-life extension
NODE_CLASS_MAPPINGS = {}
NODE_DISPLAY_NAME_MAPPINGS = {}

# Register custom API routes with ComfyUI PromptServer
try:
    from server import PromptServer
    from .server import register_routes
    register_routes(PromptServer.instance)
except Exception as e:
    logger.warning(f"h4_QoL route registration deferred or failed: {e}")

logger.info("h4_QoL Quality-of-Life extension loaded successfully (100% Offline Local Model Hover Inspector).")

__all__ = ["WEB_DIRECTORY", "NODE_CLASS_MAPPINGS", "NODE_DISPLAY_NAME_MAPPINGS"]
