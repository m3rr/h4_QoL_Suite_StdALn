/**
 * h4_qol.js - h4_QoL ComfyUI Extension Frontend
 * Injects interactive ⓘ Model Info buttons directly onto default model loader nodes.
 * Provides SHIFT + CTRL hover inspector pop-up tooltips for items in dropdown/context lists & node model widgets.
 * Dynamic node-color matching, 0% background polling, fast zero-lag canvas performance.
 */

import { app } from "/scripts/app.js";

// Session-level in-memory cache keyed by "category:model_name"
const metadataCache = new Map();

function adjustColorAlpha(colorStr, alpha) {
  if (!colorStr || typeof colorStr !== "string") {
    return `rgba(124, 77, 255, ${alpha})`;
  }
  const str = colorStr.trim();
  if (str.startsWith("#")) {
    let hex = str.slice(1);
    if (hex.length === 3) hex = hex.split("").map((c) => c + c).join("");
    if (hex.length === 6) {
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      return `rgba(${r}, ${g}, ${b}, ${alpha})`;
    }
  }
  if (str.startsWith("rgb")) {
    return str.replace(/rgb\s*\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)/, `rgba($1, $2, $3, ${alpha})`);
  }
  return `rgba(124, 77, 255, ${alpha})`;
}

function getNodeThemeColor(node) {
  if (!node) return "#7c4dff";
  if (node.color && typeof node.color === "string" && node.color.trim() !== "") {
    return node.color;
  }
  if (node.bgcolor && typeof node.bgcolor === "string" && node.bgcolor.trim() !== "") {
    return node.bgcolor;
  }
  if (typeof LGraphCanvas !== "undefined" && LGraphCanvas.node_colors) {
    const nType = (node.type || node.comfyClass || "").toLowerCase();
    if (nType.includes("lora") && LGraphCanvas.node_colors.purple) return LGraphCanvas.node_colors.purple.color;
    if (nType.includes("checkpoint") && LGraphCanvas.node_colors.green) return LGraphCanvas.node_colors.green.color;
    if (nType.includes("vae") && LGraphCanvas.node_colors.red) return LGraphCanvas.node_colors.red.color;
    if (nType.includes("clip") && LGraphCanvas.node_colors.yellow) return LGraphCanvas.node_colors.yellow.color;
    if (nType.includes("unet") && LGraphCanvas.node_colors.blue) return LGraphCanvas.node_colors.blue.color;
  }
  return "#7c4dff";
}

class H4QoLInspector {
  constructor() {
    this.modalBackdropEl = null;
    this.modalDialogEl = null;
    this.tooltipEl = null;
    this.currentHoverKey = null;
    this.isTooltipShowing = false;
    this.activeContextWidget = null;
    this.activeContextNode = null;
    this.init();
  }

  init() {
    this.injectStylesheet();
    this.createModalElements();
    this.createTooltipElement();
    this.attachGlobalEventListeners();
    this.registerExtensionHooks();
  }

  injectStylesheet() {
    const cssUrl = new URL("./h4_qol.css", import.meta.url).href;
    if (!document.querySelector(`link[href*="h4_qol.css"]`)) {
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.type = "text/css";
      link.href = cssUrl;
      document.head.appendChild(link);
    }
  }

  createModalElements() {
    if (document.getElementById("h4-qol-modal-backdrop")) {
      this.modalBackdropEl = document.getElementById("h4-qol-modal-backdrop");
      this.modalDialogEl = document.getElementById("h4-qol-modal-dialog");
      return;
    }

    const backdrop = document.createElement("div");
    backdrop.id = "h4-qol-modal-backdrop";
    backdrop.className = "h4-qol-modal-backdrop";

    const dialog = document.createElement("div");
    dialog.id = "h4-qol-modal-dialog";
    dialog.className = "h4-qol-modal-dialog";

    backdrop.appendChild(dialog);

    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) {
        this.closeModal();
      }
    });

    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && backdrop.classList.contains("h4-qol-active")) {
        this.closeModal();
      }
    });

    document.body.appendChild(backdrop);
    this.modalBackdropEl = backdrop;
    this.modalDialogEl = dialog;
  }

  createTooltipElement() {
    if (document.getElementById("h4-qol-tooltip")) {
      this.tooltipEl = document.getElementById("h4-qol-tooltip");
      return;
    }

    const tooltip = document.createElement("div");
    tooltip.id = "h4-qol-tooltip";
    tooltip.className = "h4-qol-tooltip";
    document.body.appendChild(tooltip);
    this.tooltipEl = tooltip;
  }

  attachGlobalEventListeners() {
    window.addEventListener("mousemove", (e) => this.handleGlobalMouseMove(e), true);
    window.addEventListener("keyup", (e) => this.handleGlobalKeyChange(e), true);
    window.addEventListener("keydown", (e) => this.handleGlobalKeyChange(e), true);
    window.addEventListener("mousedown", (e) => this.handleGlobalMouseDown(e), true);
    window.addEventListener("blur", () => this.hideTooltip(), true);
  }

  handleGlobalMouseDown(e) {
    if (typeof app === "undefined" || !app.canvas) return;

    const canvas = app.canvas;
    if (!canvas.canvas) return;

    const rect = canvas.canvas.getBoundingClientRect();
    if (
      e.clientX >= rect.left &&
      e.clientX <= rect.right &&
      e.clientY >= rect.top &&
      e.clientY <= rect.bottom
    ) {
      const scale = canvas.ds ? canvas.ds.scale : 1;
      const offset = canvas.ds ? canvas.ds.offset : [0, 0];
      const graphX = (e.clientX - rect.left) / scale - offset[0];
      const graphY = (e.clientY - rect.top) / scale - offset[1];

      const node = canvas.node_over || this.findNodeAtPos(graphX, graphY);
      if (node) {
        const widget = this.findModelWidgetAtPos(node, graphX, graphY);
        if (widget) {
          const targetW = widget._h4_qol_is_button ? widget._h4_qol_for_widget : widget;
          this.activeContextWidget = targetW;
          this.activeContextNode = node;
        }
      }
    }
  }

  handleGlobalMouseMove(e) {
    // Require SHIFT + CTRL keys pressed simultaneously
    if (!e.shiftKey || !e.ctrlKey) {
      this.hideTooltip();
      return;
    }

    // 1. Check if hovering over a list item (dropdown menu / context menu / combo popup)
    const listEl = e.target.closest(
      ".litemenu-entry, .litecontextmenu div, .comfy-list-item, .comfy-menu-item, [data-value], .p-dropdown-item, .p-select-option, .comfy-combo-option, .comfy-dropdown-item"
    );

    if (listEl) {
      const itemText = this.getListItemModelName(listEl);
      if (itemText) {
        let category = null;
        if (this.activeContextWidget && this.activeContextNode) {
          category = this.deduceCategory(this.activeContextWidget, this.activeContextNode);
        }
        if (!category) {
          category = this.deduceCategoryFromPath(itemText);
        }

        if (category && itemText) {
          this.showTooltipForModel(category, itemText, e.clientX, e.clientY);
          return;
        }
      }
    }

    // 2. Check if hovering over a node's selected model widget on LiteGraph canvas
    if (typeof app !== "undefined" && app.canvas && app.canvas.canvas) {
      const canvas = app.canvas;
      const rect = canvas.canvas.getBoundingClientRect();

      if (
        e.clientX >= rect.left &&
        e.clientX <= rect.right &&
        e.clientY >= rect.top &&
        e.clientY <= rect.bottom
      ) {
        const scale = canvas.ds ? canvas.ds.scale : 1;
        const offset = canvas.ds ? canvas.ds.offset : [0, 0];
        const graphX = (e.clientX - rect.left) / scale - offset[0];
        const graphY = (e.clientY - rect.top) / scale - offset[1];

        const node = canvas.node_over || this.findNodeAtPos(graphX, graphY);
        if (node) {
          const widget = this.findModelWidgetAtPos(node, graphX, graphY);
          if (widget) {
            const targetWidget = widget._h4_qol_is_button ? widget._h4_qol_for_widget : widget;
            const modelVal =
              typeof targetWidget.value === "string"
                ? targetWidget.value
                : targetWidget.value?.content || "";

            if (modelVal && modelVal.trim() !== "") {
              const category = this.deduceCategory(targetWidget, node);
              this.showTooltipForModel(category, modelVal, e.clientX, e.clientY);
              return;
            }
          }
        }
      }
    }

    // Otherwise hide tooltip
    this.hideTooltip();
  }

  handleGlobalKeyChange(e) {
    if (this.isTooltipShowing && (!e.shiftKey || !e.ctrlKey)) {
      this.hideTooltip();
    }
  }

  getListItemModelName(el) {
    if (!el) return null;

    let val = null;
    if (el.entry != null) {
      if (typeof el.entry === "string") {
        val = el.entry;
      } else if (typeof el.entry === "object") {
        val = el.entry.value || el.entry.content || el.entry.title;
      }
    }

    if (!val) {
      val = el.getAttribute("data-value") || el.dataset?.value || el.title || el.innerText || el.textContent;
    }

    if (typeof val !== "string") return null;

    val = val.replace(/[\s>►→]+$/, "").trim();

    const ignoredCmds = [
      "cancel",
      "remove",
      "bypass",
      "clone",
      "title",
      "mode",
      "inputs",
      "outputs",
      "properties",
      "collapse",
      "pin",
      "color",
      "shape",
      "copy",
      "paste",
      "search...",
    ];

    if (ignoredCmds.includes(val.toLowerCase())) {
      return null;
    }

    return val || null;
  }

  findNodeAtPos(graphX, graphY) {
    if (!app || !app.graph || !app.graph._nodes) return null;
    const nodes = app.graph._nodes;
    for (let i = nodes.length - 1; i >= 0; i--) {
      const n = nodes[i];
      if (
        n.pos &&
        n.size &&
        graphX >= n.pos[0] &&
        graphX <= n.pos[0] + n.size[0] &&
        graphY >= n.pos[1] &&
        graphY <= n.pos[1] + n.size[1]
      ) {
        return n;
      }
    }
    return null;
  }

  findModelWidgetAtPos(node, graphX, graphY) {
    if (!node || !node.widgets || node.widgets.length === 0) return null;
    if (graphX < node.pos[0] || graphX > node.pos[0] + node.size[0]) return null;

    const titleHeight = (typeof LiteGraph !== "undefined" && LiteGraph.NODE_TITLE_HEIGHT) || 30;
    let currentY = node.pos[1] + titleHeight;

    for (let i = 0; i < node.widgets.length; i++) {
      const w = node.widgets[i];
      let wHeight = 22;
      if (w.computeSize) {
        const sz = w.computeSize(node.size[0]);
        if (sz && sz[1]) wHeight = sz[1];
      } else if (w.height) {
        wHeight = w.height;
      }

      const topY = w.last_y != null ? node.pos[1] + w.last_y : currentY;
      const bottomY = topY + wHeight;

      if (graphY >= topY && graphY <= bottomY) {
        if (this.isModelWidget(w, node) || w._h4_qol_is_button) {
          return w;
        }
      }
      currentY = topY + wHeight + 4;
    }
    return null;
  }

  deduceCategoryFromPath(path) {
    if (!path || typeof path !== "string") return "checkpoints";
    const lower = path.toLowerCase();

    if (lower.includes("lora")) return "loras";
    if (lower.includes("ckpt") || lower.includes("checkpoint")) return "checkpoints";
    if (lower.includes("vae")) return "vae";
    if (lower.includes("clip")) return "clip";
    if (lower.includes("unet")) return "unet";
    if (lower.includes("controlnet") || lower.includes("control_net")) return "controlnet";
    if (lower.includes("hypernetwork")) return "hypernetworks";
    if (lower.includes("style")) return "style_models";
    if (lower.includes("upscale")) return "upscale_models";
    if (lower.includes("embedding")) return "embeddings";

    return "checkpoints";
  }

  hideTooltip() {
    if (this.tooltipEl) {
      this.tooltipEl.classList.remove("h4-qol-tooltip-visible");
    }
    this.isTooltipShowing = false;
    this.currentHoverKey = null;
  }

  showTooltipForModel(category, modelName, clientX, clientY) {
    if (!modelName || typeof modelName !== "string" || modelName.trim() === "") {
      this.hideTooltip();
      return;
    }

    const cacheKey = `${category}:${modelName}`;

    this.updateTooltipPosition(clientX, clientY);

    if (this.currentHoverKey === cacheKey && this.isTooltipShowing) {
      return;
    }

    this.currentHoverKey = cacheKey;
    this.isTooltipShowing = true;

    const data = metadataCache.get(cacheKey);

    if (data) {
      this.renderTooltipContent(data.info, modelName);
      if (this.tooltipEl) this.tooltipEl.classList.add("h4-qol-tooltip-visible");
    } else {
      this.renderTooltipLoading(modelName);
      if (this.tooltipEl) this.tooltipEl.classList.add("h4-qol-tooltip-visible");

      const url = `/h4_qol/info?category=${encodeURIComponent(category)}&name=${encodeURIComponent(modelName)}`;
      fetch(url)
        .then((res) => (res.ok ? res.json() : null))
        .then((fetchedData) => {
          if (fetchedData && fetchedData.success) {
            metadataCache.set(cacheKey, fetchedData);
            if (this.currentHoverKey === cacheKey && this.isTooltipShowing) {
              this.renderTooltipContent(fetchedData.info, modelName);
            }
          } else {
            if (this.currentHoverKey === cacheKey && this.isTooltipShowing) {
              this.renderTooltipContent(null, modelName);
            }
          }
        })
        .catch(() => {
          if (this.currentHoverKey === cacheKey && this.isTooltipShowing) {
            this.renderTooltipContent(null, modelName);
          }
        });
    }
  }

  updateTooltipPosition(clientX, clientY) {
    if (!this.tooltipEl) return;

    let posX = clientX + 15;
    let posY = clientY + 15;

    const tooltipW = this.tooltipEl.offsetWidth || 320;
    const tooltipH = this.tooltipEl.offsetHeight || 220;
    const winW = window.innerWidth;
    const winH = window.innerHeight;

    if (posX + tooltipW > winW - 12) {
      posX = clientX - tooltipW - 15;
    }
    if (posY + tooltipH > winH - 12) {
      posY = clientY - tooltipH - 15;
    }

    posX = Math.max(10, posX);
    posY = Math.max(10, posY);

    this.tooltipEl.style.left = `${posX}px`;
    this.tooltipEl.style.top = `${posY}px`;
  }

  renderTooltipLoading(modelName) {
    if (!this.tooltipEl) return;
    this.tooltipEl.textContent = "";

    const header = document.createElement("div");
    header.className = "h4-qol-tooltip-header";

    const filename = modelName.split("/").pop();
    const title = document.createElement("div");
    title.className = "h4-qol-tooltip-title";
    title.textContent = filename;
    header.appendChild(title);

    const sub = document.createElement("div");
    sub.className = "h4-qol-tooltip-filename";
    sub.textContent = modelName;
    header.appendChild(sub);

    this.tooltipEl.appendChild(header);

    const loading = document.createElement("div");
    loading.className = "h4-qol-tooltip-loading";
    loading.textContent = "Loading model info...";
    this.tooltipEl.appendChild(loading);
  }

  renderTooltipContent(info, modelName) {
    if (!this.tooltipEl) return;
    this.tooltipEl.textContent = "";

    if (!info) {
      const header = document.createElement("div");
      header.className = "h4-qol-tooltip-header";

      const filename = modelName.split("/").pop();
      const title = document.createElement("div");
      title.className = "h4-qol-tooltip-title";
      title.textContent = filename;
      header.appendChild(title);

      const sub = document.createElement("div");
      sub.className = "h4-qol-tooltip-filename";
      sub.textContent = modelName;
      header.appendChild(sub);

      this.tooltipEl.appendChild(header);

      const empty = document.createElement("div");
      empty.className = "h4-qol-tooltip-empty";
      empty.textContent = "No local sidecar info";
      this.tooltipEl.appendChild(empty);
      return;
    }

    const header = document.createElement("div");
    header.className = "h4-qol-tooltip-header";

    const title = document.createElement("div");
    title.className = "h4-qol-tooltip-title";
    title.textContent = info.name || info.filename;
    header.appendChild(title);

    const filenameEl = document.createElement("div");
    filenameEl.className = "h4-qol-tooltip-filename";
    filenameEl.textContent = info.filename;
    header.appendChild(filenameEl);

    this.tooltipEl.appendChild(header);

    // Badges
    const badges = document.createElement("div");
    badges.className = "h4-qol-tooltip-badges";

    if (info.type) {
      const typeBadge = document.createElement("span");
      typeBadge.className = `h4-qol-badge h4-qol-type-${info.type.toLowerCase()}`;
      typeBadge.textContent = info.type;
      badges.appendChild(typeBadge);
    }

    if (info.baseModel) {
      const baseBadge = document.createElement("span");
      baseBadge.className = "h4-qol-badge h4-qol-base-model";
      baseBadge.textContent = info.baseModel;
      badges.appendChild(baseBadge);
    }

    if (info.version) {
      const verBadge = document.createElement("span");
      verBadge.className = "h4-qol-badge h4-qol-version";
      verBadge.textContent = info.version;
      badges.appendChild(verBadge);
    }

    if (badges.children.length > 0) {
      this.tooltipEl.appendChild(badges);
    }

    // Preview image
    if (info.preview && info.preview.available && info.preview.url) {
      const imgContainer = document.createElement("div");
      imgContainer.className = "h4-qol-tooltip-preview-container";

      const img = document.createElement("img");
      img.className = "h4-qol-tooltip-preview-img";
      img.src = info.preview.url;
      img.alt = info.name || "Preview";

      imgContainer.appendChild(img);
      this.tooltipEl.appendChild(imgContainer);
    }

    // Trigger words
    if (info.triggerWords && info.triggerWords.length > 0) {
      const triggerSec = document.createElement("div");
      triggerSec.className = "h4-qol-tooltip-triggers";

      const triggerTitle = document.createElement("div");
      triggerTitle.className = "h4-qol-tooltip-triggers-title";
      triggerTitle.textContent = `Trigger Words (${info.triggerWords.length})`;
      triggerSec.appendChild(triggerTitle);

      const triggerList = document.createElement("div");
      triggerList.className = "h4-qol-tooltip-trigger-pills";

      const displayTriggers = info.triggerWords.slice(0, 8);
      displayTriggers.forEach((word) => {
        const pill = document.createElement("span");
        pill.className = "h4-qol-tooltip-trigger-pill";
        pill.textContent = word;
        triggerList.appendChild(pill);
      });

      if (info.triggerWords.length > 8) {
        const morePill = document.createElement("span");
        morePill.className = "h4-qol-tooltip-trigger-pill";
        morePill.style.opacity = "0.7";
        morePill.textContent = `+${info.triggerWords.length - 8} more`;
        triggerList.appendChild(morePill);
      }

      triggerSec.appendChild(triggerList);
      this.tooltipEl.appendChild(triggerSec);
    }

    // Description snippet
    if (info.description) {
      const descEl = document.createElement("div");
      descEl.className = "h4-qol-tooltip-desc";
      descEl.textContent = info.description;
      this.tooltipEl.appendChild(descEl);
    }

    // Footer metadata source
    if (info.metadataSource) {
      const footer = document.createElement("div");
      footer.className = "h4-qol-tooltip-footer";
      footer.textContent = `Model Sidecar: ${info.metadataSource}`;
      this.tooltipEl.appendChild(footer);
    }
  }

  closeModal() {
    if (this.modalBackdropEl) {
      this.modalBackdropEl.classList.remove("h4-qol-active");
    }
  }

  registerExtensionHooks() {
    const self = this;

    app.registerExtension({
      name: "h4_QoL.ModelInfoButton",

      async nodeCreated(node) {
        self.attachInfoButtonsToNode(node);
      },

      async loadedGraphNode(node) {
        self.attachInfoButtonsToNode(node);
      },

      async setup() {
        console.log("[h4_QoL] Model Info button extension initialized successfully.");
      },
    });
  }

  attachInfoButtonsToNode(node) {
    if (!node || !node.widgets || node.widgets.length === 0) return;

    const targetWidgets = [];
    for (let i = 0; i < node.widgets.length; i++) {
      const w = node.widgets[i];
      if (w && !w._h4_qol_has_info_btn && this.isModelWidget(w, node)) {
        targetWidgets.push(w);
      }
    }

    if (targetWidgets.length === 0) return;

    for (let i = 0; i < targetWidgets.length; i++) {
      const widget = targetWidgets[i];
      widget._h4_qol_has_info_btn = true;

      const infoBtn = node.addWidget(
        "button",
        "ⓘ Model Info",
        null,
        () => {
          const val = widget.value;
          const cat = this.deduceCategory(widget, node);
          this.openModelInfoModal(cat, val);
        },
        { serialize: false }
      );

      infoBtn._h4_qol_is_button = true;
      infoBtn._h4_qol_for_widget = widget;

      // Custom draw dynamically matching node header / theme color
      infoBtn.draw = function (ctx, node, widget_width, y, widget_height) {
        const margin = 10;
        const btnW = widget_width - margin * 2;
        const btnH = Math.min(widget_height || 22, 22);

        const nodeColor = getNodeThemeColor(node);
        const fillStyle = adjustColorAlpha(nodeColor, 0.28);
        const strokeStyle = adjustColorAlpha(nodeColor, 0.75);

        ctx.save();
        ctx.fillStyle = fillStyle;
        ctx.strokeStyle = strokeStyle;
        ctx.lineWidth = 1.2;

        if (ctx.roundRect) {
          ctx.beginPath();
          ctx.roundRect(margin, y, btnW, btnH, 5);
          ctx.fill();
          ctx.stroke();
        } else {
          ctx.fillRect(margin, y, btnW, btnH);
          ctx.strokeRect(margin, y, btnW, btnH);
        }

        ctx.fillStyle = "#ffffff";
        ctx.font = "bold 11px sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText("ⓘ Model Info", margin + btnW / 2, y + btnH / 2);
        ctx.restore();
      };

      // Place button directly after target widget
      const widgetIdx = node.widgets.indexOf(widget);
      const btnIdx = node.widgets.indexOf(infoBtn);
      if (widgetIdx > -1 && btnIdx > -1 && btnIdx !== widgetIdx + 1) {
        node.widgets.splice(btnIdx, 1);
        node.widgets.splice(widgetIdx + 1, 0, infoBtn);
      }
    }
  }

  isModelWidget(widget, node) {
    if (!widget || widget._h4_qol_is_button || widget.name === "ⓘ Model Info" || widget.name === "ⓘ Sidecar Info") {
      return false;
    }

    const wName = (widget.name || "").toLowerCase();
    const val = typeof widget.value === "string" ? widget.value.toLowerCase() : "";

    const modelWidgetPatterns = [
      "ckpt_name",
      "lora_name",
      "vae_name",
      "clip_name",
      "unet_name",
      "control_net_name",
      "controlnet_name",
      "style_model_name",
      "hypernetwork_name",
      "upscale_model_name",
      "model_name",
      "embedding_name",
    ];

    if (modelWidgetPatterns.some((pattern) => wName.includes(pattern))) {
      return true;
    }

    const modelExtensions = [".safetensors", ".ckpt", ".pt", ".bin", ".gguf", ".sft", ".onnx"];
    if (modelExtensions.some((ext) => val.endsWith(ext))) {
      return true;
    }

    if (widget.options && Array.isArray(widget.options.values)) {
      const hasModelOpt = widget.options.values.some(
        (v) => typeof v === "string" && modelExtensions.some((ext) => v.toLowerCase().endsWith(ext))
      );
      if (hasModelOpt) return true;
    }

    return false;
  }

  deduceCategory(widget, node) {
    const wName = (widget.name || "").toLowerCase();
    const nType = (node.type || node.comfyClass || "").toLowerCase();

    if (wName.includes("lora") || nType.includes("lora")) return "loras";
    if (wName.includes("ckpt") || wName.includes("checkpoint") || nType.includes("checkpoint")) return "checkpoints";
    if (wName.includes("vae") || nType.includes("vae")) return "vae";
    if (wName.includes("clip") || nType.includes("clip")) return "clip";
    if (wName.includes("unet") || nType.includes("unet")) return "unet";
    if (wName.includes("control_net") || wName.includes("controlnet") || nType.includes("controlnet")) return "controlnet";
    if (wName.includes("hypernetwork") || nType.includes("hypernetwork")) return "hypernetworks";
    if (wName.includes("style_model") || nType.includes("stylemodel")) return "style_models";
    if (wName.includes("upscale_model") || nType.includes("upscale")) return "upscale_models";
    if (wName.includes("embedding")) return "embeddings";

    return "checkpoints";
  }

  async openModelInfoModal(category, modelName) {
    if (!modelName || typeof modelName !== "string" || modelName.trim() === "") {
      this.renderNothingToShowModal("No model selected.");
      return;
    }

    const cacheKey = `${category}:${modelName}`;
    let data = metadataCache.get(cacheKey);

    if (!data) {
      try {
        const url = `/h4_qol/info?category=${encodeURIComponent(category)}&name=${encodeURIComponent(modelName)}`;
        const response = await fetch(url);
        if (response.ok) {
          data = await response.json();
          if (data && data.success) {
            metadataCache.set(cacheKey, data);
          }
        }
      } catch (err) {
        console.warn("[h4_QoL] Failed to fetch model info:", err);
      }
    }

    if (!data || !data.info) {
      this.renderNothingToShowModal(modelName);
      return;
    }

    const info = data.info;
    const hasData =
      info.metadataSource ||
      (info.preview && info.preview.available) ||
      info.description ||
      (info.triggerWords && info.triggerWords.length > 0) ||
      (info.tags && info.tags.length > 0);

    if (!hasData) {
      this.renderNothingToShowModal(modelName);
      return;
    }

    this.renderFullModal(info);
  }

  renderNothingToShowModal(modelName) {
    if (!this.modalDialogEl) return;
    this.modalDialogEl.textContent = "";

    const closeBtn = document.createElement("button");
    closeBtn.className = "h4-qol-modal-close";
    closeBtn.innerHTML = "&times;";
    closeBtn.addEventListener("click", () => this.closeModal());
    this.modalDialogEl.appendChild(closeBtn);

    const header = document.createElement("div");
    header.className = "h4-qol-header";

    const filename = modelName.split("/").pop();
    const title = document.createElement("div");
    title.className = "h4-qol-title";
    title.textContent = filename;
    header.appendChild(title);

    const filenameEl = document.createElement("div");
    filenameEl.className = "h4-qol-filename";
    filenameEl.textContent = modelName;
    header.appendChild(filenameEl);

    this.modalDialogEl.appendChild(header);

    const emptyState = document.createElement("div");
    emptyState.className = "h4-qol-nothing-to-show";
    emptyState.textContent = "Nothing to show";

    this.modalDialogEl.appendChild(emptyState);
    this.modalBackdropEl.classList.add("h4-qol-active");
  }

  renderFullModal(info) {
    if (!this.modalDialogEl) return;
    this.modalDialogEl.textContent = "";

    const closeBtn = document.createElement("button");
    closeBtn.className = "h4-qol-modal-close";
    closeBtn.innerHTML = "&times;";
    closeBtn.addEventListener("click", () => this.closeModal());
    this.modalDialogEl.appendChild(closeBtn);

    const header = document.createElement("div");
    header.className = "h4-qol-header";

    const title = document.createElement("div");
    title.className = "h4-qol-title";
    title.textContent = info.name || info.filename;
    header.appendChild(title);

    const filenameEl = document.createElement("div");
    filenameEl.className = "h4-qol-filename";
    filenameEl.textContent = info.filename;
    header.appendChild(filenameEl);

    const badges = document.createElement("div");
    badges.className = "h4-qol-badges";

    if (info.type) {
      const typeBadge = document.createElement("span");
      typeBadge.className = `h4-qol-badge h4-qol-type-${info.type.toLowerCase()}`;
      typeBadge.textContent = info.type;
      badges.appendChild(typeBadge);
    }

    if (info.baseModel) {
      const baseBadge = document.createElement("span");
      baseBadge.className = "h4-qol-badge h4-qol-base-model";
      baseBadge.textContent = info.baseModel;
      badges.appendChild(baseBadge);
    }

    if (info.version) {
      const verBadge = document.createElement("span");
      verBadge.className = "h4-qol-badge h4-qol-version";
      verBadge.textContent = info.version;
      badges.appendChild(verBadge);
    }

    header.appendChild(badges);
    this.modalDialogEl.appendChild(header);

    if (info.preview && info.preview.available && info.preview.url) {
      const imgContainer = document.createElement("div");
      imgContainer.className = "h4-qol-preview-container";

      const img = document.createElement("img");
      img.className = "h4-qol-preview-img";
      img.src = info.preview.url;
      img.alt = info.name || "Model Preview";

      imgContainer.appendChild(img);
      this.modalDialogEl.appendChild(imgContainer);
    }

    if (info.triggerWords && info.triggerWords.length > 0) {
      const triggerSec = document.createElement("div");
      triggerSec.className = "h4-qol-triggers-section";

      const triggerHeader = document.createElement("div");
      triggerHeader.className = "h4-qol-triggers-header";

      const secTitle = document.createElement("span");
      secTitle.className = "h4-qol-section-title";
      secTitle.textContent = `Trigger Words (${info.triggerWords.length})`;
      triggerHeader.appendChild(secTitle);

      const copyBtn = document.createElement("button");
      copyBtn.className = "h4-qol-copy-btn";
      copyBtn.textContent = "Copy";
      copyBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        const copyText = info.triggerWords.join(", ");
        navigator.clipboard.writeText(copyText).then(() => {
          copyBtn.textContent = "Copied!";
          copyBtn.classList.add("h4-qol-copied");
          setTimeout(() => {
            copyBtn.textContent = "Copy";
            copyBtn.classList.remove("h4-qol-copied");
          }, 1500);
        });
      });
      triggerHeader.appendChild(copyBtn);

      triggerSec.appendChild(triggerHeader);

      const triggerList = document.createElement("div");
      triggerList.className = "h4-qol-trigger-list";

      info.triggerWords.forEach((word) => {
        const pill = document.createElement("span");
        pill.className = "h4-qol-trigger-pill";
        pill.textContent = word;
        triggerList.appendChild(pill);
      });

      triggerSec.appendChild(triggerList);
      this.modalDialogEl.appendChild(triggerSec);
    }

    if (info.description) {
      const descSec = document.createElement("div");
      descSec.className = "h4-qol-description-section";

      const descTitle = document.createElement("div");
      descTitle.className = "h4-qol-section-title";
      descTitle.style.marginBottom = "4px";
      descTitle.textContent = "Description";
      descSec.appendChild(descTitle);

      const descText = document.createElement("div");
      descText.className = "h4-qol-description-text";
      descText.textContent = info.description;

      descSec.appendChild(descText);
      this.modalDialogEl.appendChild(descSec);
    }

    if (info.tags && info.tags.length > 0) {
      const tagsList = document.createElement("div");
      tagsList.className = "h4-qol-tags-list";

      info.tags.forEach((tag) => {
        const tagPill = document.createElement("span");
        tagPill.className = "h4-qol-tag-pill";
        tagPill.textContent = `#${tag}`;
        tagsList.appendChild(tagPill);
      });

      this.modalDialogEl.appendChild(tagsList);
    }

    if (info.metadataSource) {
      const metaFooter = document.createElement("div");
      metaFooter.className = "h4-qol-meta-source";
      metaFooter.textContent = `Model Sidecar: ${info.metadataSource}`;
      this.modalDialogEl.appendChild(metaFooter);
    }

    this.modalBackdropEl.classList.add("h4-qol-active");
  }
}

// Instantiate Inspector
new H4QoLInspector();
