# h4_QoL - ComfyUI Local Model Sidecar Inspector

**h4_QoL** is a lightweight, production-grade Quality-of-Life custom node extension for [ComfyUI](https://github.com/comfyanonymous/ComfyUI).

It injects an interactive **`ⓘ Sidecar Info`** button directly onto all default ComfyUI model loader nodes (Checkpoints, LoRAs, VAE, CLIP, UNET, ControlNet, etc.). When clicked, a modal inspector opens displaying that model's adjacent local preview image, metadata, and trigger words with a 1-click **Copy** button.

If a model has no local sidecar metadata or preview image saved on the system, the modal cleanly displays **"Nothing to show"**.

---

## 🔒 100% Offline / Zero-Network Guarantee

This extension strictly adheres to a **Zero-Network Contract**:
* **No external HTTP/HTTPS requests** (Zero calls to CivitAI, HuggingFace, GitHub, or any remote server).
* **No API key inputs**, remote fallback logic, model hashing services, sync queues, or telemetry.
* **100% Local Filesystem Resolution**: All images and metadata are read strictly from adjacent sidecar files residing in your configured ComfyUI model directories.
* Same-origin browser communication only (`/h4_qol/info` and `/h4_qol/preview`).

---

## 🚀 Installation & Setup

1. Copy or clone the `h4_QoL_Suite` folder into your ComfyUI `custom_nodes/` directory:
   ```bash
   cd ComfyUI/custom_nodes/
   git clone https://github.com/your-repo/h4_QoL_Suite.git
   ```
2. Restart your ComfyUI server.
3. Open ComfyUI in your browser. All model loader nodes now feature an inline **`ⓘ Sidecar Info`** button directly below the model selector widget.

---

## 📂 Nested Folder & Subdirectory Support

ComfyUI allows organizing models inside subfolders (e.g. `characters/anime/v2/my_model.safetensors`).

`h4_QoL` full accounts for this organizational structure:
* When a model nested inside folders is selected in the widget, clicking **`ⓘ Sidecar Info`** securely resolves sidecars in that exact subfolder:
  * `models/loras/characters/anime/v2/my_model.preview.png`
  * `models/loras/characters/anime/v2/my_model.civitai.info`
  * `models/loras/characters/anime/v2/my_model.json`
  * `models/loras/characters/anime/v2/my_model.txt`

---

## 🎯 Supported Loader Widgets & Nodes

`h4_QoL` non-destructively hooks standard ComfyUI model loader nodes without replacing original nodes or altering workflow state:

| Loader Node Type | Widget Parameter Name | Model Category |
| :--- | :--- | :--- |
| **Load Checkpoint** (`CheckpointLoaderSimple`, `Load Checkpoint With Config`) | `ckpt_name` | `checkpoints` |
| **Load LoRA** (`LoraLoader`, `LoraLoaderModelOnly`) | `lora_name` | `loras` |
| **Load VAE** (`VAELoader`) | `vae_name` | `vae` |
| **Load CLIP** (`CLIPLoader`) | `clip_name` | `clip` |
| **UNET Loader** (`UNETLoader`) | `unet_name` | `unet` |
| **ControlNet Loader** (`ControlNetLoader`) | `control_net_name` / `controlnet_name` | `controlnet` |
| **Hypernetwork Loader** | `hypernetwork_name` | `hypernetworks` |
| **Style Model Loader** | `style_model_name` | `style_models` |
| **Upscale Model Loader** | `upscale_model_name` | `upscale_models` |
| **Embeddings / Textual Inversion** | `embedding_name` | `embeddings` |

---

## 📁 Sidecar Naming Conventions & Resolution Priority

For a model located at `models/loras/characters/cyberpunk_girl.safetensors`, `h4_QoL` resolves adjacent files sharing the exact same filename stem (`cyberpunk_girl`):

### 1. Preview Image Candidates (Priority Order):
1. `cyberpunk_girl.preview.png`
2. `cyberpunk_girl.preview.jpg`
3. `cyberpunk_girl.preview.jpeg`
4. `cyberpunk_girl.preview.webp`
5. `cyberpunk_girl.png`
6. `cyberpunk_girl.jpg`
7. `cyberpunk_girl.jpeg`
8. `cyberpunk_girl.webp`

### 2. Metadata Candidates (Priority Order):
1. `cyberpunk_girl.civitai.info` (JSON format)
2. `cyberpunk_girl.json` (JSON format)
3. `cyberpunk_girl.txt` (Human-readable text format)

---

## 📖 USE CASE SCENARIOS & EXPECTED BEHAVIOR

### Scenario 1: Complete CivitAI Info Sidecar + Preview Image
* **Files on Disk**: `models/loras/anime_char.safetensors`, `anime_char.preview.png`, `anime_char.civitai.info`
* **User Experience**: Clicking `ⓘ Sidecar Info` opens the modal inspector displaying the preview image, model badges (`LORA`, `SDXL 1.0`, `v1.0`), trigger word pills with a working **Copy** button, HTML-cleaned description notes, and a tag indicating `Sidecar: anime_char.civitai.info`.

### Scenario 2: Nested Subfolders
* **Files on Disk**: `models/loras/folder/subfolder/hero.safetensors`, `hero.preview.png`, `hero.json`
* **User Experience**: Clicking `ⓘ Sidecar Info` resolves sidecars within `models/loras/folder/subfolder/` and displays full metadata seamlessly.

### Scenario 3: Un-annotated Model (No Sidecars)
* **Files on Disk**: `models/loras/raw_experiment.safetensors`
* **User Experience**: Clicking `ⓘ Sidecar Info` opens the modal inspector displaying **"Nothing to show"**.

### Scenario 4: Plain Text Notes Sidecar (`.txt`)
* **Files on Disk**: `models/loras/custom_style.safetensors`, `custom_style.txt`
* **User Experience**: Displays text in the scrollable description area and automatically extracts trigger words if formatted.

---

## 🛠️ JSON Schema Reference

`h4_QoL` normalizes all local metadata formats into a unified response schema:

```json
{
  "success": true,
  "info": {
    "filename": "foo.safetensors",
    "name": "foo",
    "type": "LORA",
    "version": "v1.0",
    "baseModel": "SDXL 1.0",
    "description": "Local model description text...",
    "triggerWords": ["word1", "word2"],
    "tags": ["tag1", "tag2"],
    "preview": {
      "available": true,
      "url": "/h4_qol/preview?category=loras&name=characters/foo.preview.png"
    },
    "metadataSource": "foo.civitai.info"
  }
}
```

---

## 🛡️ Quality & Security Protections

* **Path Containment Enforcement**: Prevents directory traversal attacks (`../`, drive prefixes) using strict path normalization and `os.path.commonpath` verification against allowed category roots.
* **Strict Image Extension Allowlist**: Serves only `.png`, `.jpg`, `.jpeg`, and `.webp` files.
* **Resilient Parsing**: Malformed JSON or corrupted text files fail gracefully without breaking ComfyUI endpoints.
* **XSS Prevention**: DOM elements are generated using native text node binding (`textContent`); raw HTML content from sidecars is never executed.
