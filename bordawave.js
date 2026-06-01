/**
 * Bordawave Checkout SDK  v1.1.0
 *
 * Drop-in payment SDK for Bordawave merchant websites.
 *
 * Usage:
 *   <script src="https://js.bordawave.com/v1/bordawave.js"></script>
 *
 *   BordawaveCheckout.open({
 *     checkoutKey: "bw_pub_...",
 *     appId: "bw_app_...",
 *     items: [
 *       { productId: "65f...", quantity: 1 },
 *       { productId: "65a...", quantity: 2 },
 *     ],
 *     customer: { name: "Jane Doe", email: "jane@example.com" }, // optional
 *     onSuccess: function(data) { console.log("initiated", data); },
 *     onError:   function(err)  { console.error("error", err); },
 *   });
 *
 * NOTE: Minify + obfuscate this file before hosting (e.g. with terser + javascript-obfuscator).
 */

(function (global) {
  "use strict";

  // var _API_BASE = "http://localhost:3031/api/v1";
  var _API_BASE = "https://api.business.bordawave.com/api/v1";

  function _validateConfig(cfg) {
    if (!cfg || typeof cfg !== "object") {
      throw new Error("[Bordawave] Configuration object is required.");
    }
    if (!cfg.checkoutKey || typeof cfg.checkoutKey !== "string") {
      throw new Error("[Bordawave] checkoutKey is required.");
    }
    if (!cfg.appId || typeof cfg.appId !== "string") {
      throw new Error("[Bordawave] appId is required.");
    }
    if (!Array.isArray(cfg.items) || cfg.items.length === 0) {
      throw new Error("[Bordawave] items must be a non-empty array.");
    }
    for (var i = 0; i < cfg.items.length; i++) {
      var item = cfg.items[i];
      if (!item.productId || typeof item.productId !== "string") {
        throw new Error("[Bordawave] items[" + i + "].productId is required.");
      }
      if (!item.quantity || Number(item.quantity) < 1) {
        throw new Error("[Bordawave] items[" + i + "].quantity must be >= 1.");
      }
    }
  }

  function _showLoader() {
    var existing = document.getElementById("__bw_loader__");
    if (existing) return;

    var overlay = document.createElement("div");
    overlay.id = "__bw_loader__";
    overlay.style.cssText = [
      "position:fixed",
      "inset:0",
      "z-index:2147483647",
      "background:rgba(0,0,0,0.45)",
      "display:flex",
      "align-items:center",
      "justify-content:center",
      "font-family:sans-serif",
    ].join(";");

    var box = document.createElement("div");
    box.style.cssText = [
      "background:#fff",
      "border-radius:16px",
      "padding:32px 40px",
      "text-align:center",
      "box-shadow:0 8px 32px rgba(0,0,0,0.18)",
      "min-width:220px",
    ].join(";");

    var spinner = document.createElement("div");
    spinner.style.cssText = [
      "width:40px",
      "height:40px",
      "border:4px solid #e5e7eb",
      "border-top-color:#16a34a",
      "border-radius:50%",
      "margin:0 auto 16px",
      "animation:__bw_spin__ 0.7s linear infinite",
    ].join(";");

    var style = document.createElement("style");
    style.textContent =
      "@keyframes __bw_spin__{to{transform:rotate(360deg)}}";
    document.head.appendChild(style);

    var text = document.createElement("p");
    text.textContent = "Preparing checkout…";
    text.style.cssText = "margin:0;color:#374151;font-size:14px;font-weight:500";

    var brand = document.createElement("p");
    brand.textContent = "Secured by Bordawave";
    brand.style.cssText =
      "margin:10px 0 0;color:#9ca3af;font-size:11px;letter-spacing:0.03em";

    box.appendChild(spinner);
    box.appendChild(text);
    box.appendChild(brand);
    overlay.appendChild(box);
    document.body.appendChild(overlay);
  }

  function _hideLoader() {
    var el = document.getElementById("__bw_loader__");
    if (el) el.parentNode.removeChild(el);
  }

  function _open(cfg) {
    try {
      _validateConfig(cfg);
    } catch (e) {
      if (typeof cfg.onError === "function") cfg.onError(e.message);
      else console.error(e.message);
      return;
    }

    _showLoader();

    var payload = {
      checkoutKey: cfg.checkoutKey,
      appId: cfg.appId,
      items: cfg.items.map(function (item) {
        return { productId: item.productId, quantity: Number(item.quantity) };
      }),
    };

    if (cfg.customer && typeof cfg.customer === "object") {
      payload.customer = {
        name: cfg.customer.name || undefined,
        email: cfg.customer.email || undefined,
      };
    }

    fetch(_API_BASE + "/checkout/initiate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    })
      .then(function (res) {
        return res.json().then(function (data) {
          return { ok: res.ok, status: res.status, data: data };
        });
      })
      .then(function (result) {
        _hideLoader();

        if (!result.ok) {
          var errMsg = (result.data && result.data.error) || "Checkout failed";
          if (typeof cfg.onError === "function") cfg.onError(errMsg);
          else console.error("[Bordawave] " + errMsg);
          return;
        }

        if (typeof cfg.onSuccess === "function") cfg.onSuccess(result.data);

        // Redirect to hosted checkout page
        window.location.href = result.data.checkoutUrl;
      })
      .catch(function (err) {
        _hideLoader();
        var msg = (err && err.message) || "Network error";
        if (typeof cfg.onError === "function") cfg.onError(msg);
        else console.error("[Bordawave] " + msg);
      });
  }

  // Expose global
  global.BordawaveCheckout = { open: _open };
})(typeof window !== "undefined" ? window : this);
