/**
 * Bordawave Checkout SDK  v1.1.1
 *
 * Drop-in payment SDK for Bordawave merchant websites.
 * NGN  → Flutterwave (redirect to hosted page)
 * USD / EUR / GBP / CAD / AUD → NMI/Kurv inline card dialog
 *
 * Usage:
 *   <script src="https://cdn.jsdelivr.net/gh/Bordawave/bordawave-sdk@1.1.1/bordawave.min.js"></script>
 *
 *   BordawaveCheckout.open({
 *     checkoutKey: "bdw_b2b_pub_...",
 *     appId:       "bw_app_...",
 *     items: [
 *       { productId: "65f...", quantity: 1 },
 *     ],
 *     customer: { name: "Jane Doe", email: "jane@example.com" },  // optional
 *     onSuccess: function(data) {},
 *     onError:   function(msg)  {},
 *   });
 */

(function (global) {
  "use strict";

  var _API_BASE = "https://api3b2b.bordawave.com/api/v1";
  var _COLLECT_JS_URL = "https://secure.networkmerchants.com/token/Collect.js";

  // ── Validation ──────────────────────────────────────────────────────────────

  function _validate(cfg) {
    if (!cfg || typeof cfg !== "object") throw new Error("[Bordawave] Config object required.");
    if (!cfg.checkoutKey || typeof cfg.checkoutKey !== "string") throw new Error("[Bordawave] checkoutKey is required.");
    if (!cfg.appId       || typeof cfg.appId       !== "string") throw new Error("[Bordawave] appId is required.");
    if (!Array.isArray(cfg.items) || cfg.items.length === 0)     throw new Error("[Bordawave] items must be a non-empty array.");
    for (var i = 0; i < cfg.items.length; i++) {
      var it = cfg.items[i];
      if (!it.productId || typeof it.productId !== "string") throw new Error("[Bordawave] items[" + i + "].productId required.");
      if (!it.quantity   || Number(it.quantity) < 1)         throw new Error("[Bordawave] items[" + i + "].quantity must be >= 1.");
    }
  }

  // ── DOM helper ──────────────────────────────────────────────────────────────

  function _el(tag, attrs, text) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === "style") node.style.cssText = attrs[k];
        else node.setAttribute(k, attrs[k]);
      });
    }
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function _fmt(amount, currency) {
    try {
      return new Intl.NumberFormat("en-US", { style: "currency", currency: currency, minimumFractionDigits: 2 }).format(amount);
    } catch (e) {
      return currency + " " + parseFloat(amount).toFixed(2);
    }
  }

  // ── Loader overlay ──────────────────────────────────────────────────────────

  function _showLoader(msg) {
    if (document.getElementById("__bw_loader__")) {
      var t = document.querySelector("#__bw_loader__ p");
      if (t) t.textContent = msg || "Preparing checkout…";
      return;
    }
    var style = document.createElement("style");
    style.id = "__bw_loader_style__";
    style.textContent = "@keyframes __bw_spin__{to{transform:rotate(360deg)}}";
    document.head.appendChild(style);

    var overlay = _el("div", { id: "__bw_loader__", style: "position:fixed;inset:0;z-index:2147483647;background:rgba(0,0,0,0.5);display:flex;align-items:center;justify-content:center;font-family:sans-serif" });
    var box     = _el("div", { style: "background:#fff;border-radius:16px;padding:32px 40px;text-align:center;box-shadow:0 8px 32px rgba(0,0,0,0.18);min-width:220px" });
    var spinner = _el("div", { style: "width:36px;height:36px;border:3px solid #e5e7eb;border-top-color:#0d9488;border-radius:50%;margin:0 auto 16px;animation:__bw_spin__ 0.7s linear infinite" });
    var text    = _el("p",   { style: "margin:0;color:#374151;font-size:14px;font-weight:500" }, msg || "Preparing checkout…");
    var brand   = _el("p",   { style: "margin:8px 0 0;color:#9ca3af;font-size:11px;letter-spacing:0.03em" }, "Secured by Bordawave");
    box.appendChild(spinner); box.appendChild(text); box.appendChild(brand);
    overlay.appendChild(box);
    document.body.appendChild(overlay);
  }

  function _hideLoader() {
    var el = document.getElementById("__bw_loader__");
    if (el) el.parentNode.removeChild(el);
    var st = document.getElementById("__bw_loader_style__");
    if (st) st.parentNode.removeChild(st);
  }

  // ── Load Collect.js (bordapay pattern) ─────────────────────────────────────
  // bordapay sets data-tokenization-key on the <script> tag BEFORE appending to DOM.
  // Collect.js reads that attribute when it executes — it must never be passed
  // to CollectJS.configure(). We mirror that pattern exactly.

  var _collectJsReady = false;

  function _loadCollectJs(publicKey, cb) {
    if (!publicKey) {
      cb(new Error("NMI tokenization key missing — set NMI_CHECKOUT_PUBLIC_KEY on the server."));
      return;
    }

    // Script already loaded with same key — reuse it (mirrors bordapay single-load pattern)
    if (_collectJsReady && document.getElementById("__bw_collectjs__")) {
      cb(null);
      return;
    }

    // Remove stale script if present
    var existing = document.getElementById("__bw_collectjs__");
    if (existing) { existing.parentNode.removeChild(existing); }
    _collectJsReady = false;

    var script = document.createElement("script");
    script.id  = "__bw_collectjs__";
    script.src = _COLLECT_JS_URL;
    // ↓ bordapay: setAttribute BEFORE appendChild so Collect.js reads it on execution
    script.setAttribute("data-tokenization-key", publicKey);
    script.async   = true;
    script.onload  = function () { _collectJsReady = true; cb(null); };
    script.onerror = function () { cb(new Error("Failed to load payment tokenizer.")); };
    document.body.appendChild(script);
  }

  // ── NMI inline card dialog ──────────────────────────────────────────────────

  function _showCardDialog(pkg, cfg, resolve, reject) {
    var css = [
      "@keyframes __bw_fadein__{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:translateY(0)}}",
      ".__bw_wrap__{position:fixed;inset:0;z-index:2147483646;background:rgba(0,0,0,0.55);display:flex;align-items:center;justify-content:center;padding:16px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif}",
      ".__bw_box__{background:#fff;border-radius:20px;width:100%;max-width:420px;box-shadow:0 24px 64px rgba(0,0,0,0.22);animation:__bw_fadein__ 0.25s ease}",
      ".__bw_head__{padding:20px 24px 16px;border-bottom:1px solid #f0f0ec;display:flex;align-items:flex-start;justify-content:space-between;gap:12px}",
      ".__bw_body__{padding:20px 24px}",
      ".__bw_foot__{padding:0 24px 24px}",
      ".__bw_x__{background:none;border:none;cursor:pointer;color:#9ca3af;font-size:20px;line-height:1;padding:2px}",
      ".__bw_x_:hover{color:#374151}",
      ".__bw_sum__{background:#f0fdf9;border:1px solid #ccfbf1;border-radius:12px;padding:14px 16px;margin-bottom:18px}",
      ".__bw_lbl__{display:block;font-size:11px;font-weight:600;color:#6b7280;text-transform:uppercase;letter-spacing:.05em;margin-bottom:5px}",
      ".__bw_hf__{border:1.5px solid #e5e7eb;border-radius:10px;padding:11px 12px;min-height:44px;background:#fff;transition:border-color .15s;box-sizing:border-box}",
      ".__bw_hf_:focus-within{border-color:#0d9488;box-shadow:0 0 0 3px rgba(13,148,136,.12)}",
      ".__bw_g2__{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:14px}",
      ".__bw_btn__{width:100%;background:#0d9488;color:#fff;border:none;border-radius:12px;padding:14px;font-size:15px;font-weight:700;cursor:pointer;transition:background .15s}",
      ".__bw_btn_:hover{background:#0f766e}",
      ".__bw_btn_:disabled{opacity:.5;cursor:not-allowed}",
      ".__bw_err__{background:#fef2f2;border:1px solid #fecaca;border-radius:8px;padding:10px 12px;font-size:12px;color:#b91c1c;margin-top:12px;display:none}",
    ].join("");

    var style = document.createElement("style");
    style.id = "__bw_ds__";
    style.textContent = css;
    document.head.appendChild(style);

    // Wrap + box
    var wrap = _el("div", { class: "__bw_wrap__", id: "__bw_wrap__" });
    var box  = _el("div", { class: "__bw_box__",  id: "__bw_box__" });

    // Header
    var head = _el("div", { class: "__bw_head__" });
    var hl   = _el("div");
    hl.appendChild(_el("p", { style: "margin:0;font-size:16px;font-weight:700;color:#111827" }, "Card Payment"));
    hl.appendChild(_el("p", { style: "margin:4px 0 0;font-size:12px;color:#9ca3af" }, "Encrypted & secure — details never stored"));
    var xBtn = _el("button", { class: "__bw_x__", type: "button" }, "✕");
    xBtn.onclick = _destroyDialog;
    head.appendChild(hl); head.appendChild(xBtn);

    // Body
    var body = _el("div", { class: "__bw_body__" });

    // Summary
    var sum = _el("div", { class: "__bw_sum__" });
    sum.appendChild(_el("p", { style: "margin:0 0 2px;font-size:13px;font-weight:700;color:#065f46" }, pkg.title));
    if (pkg.businessName) sum.appendChild(_el("p", { style: "margin:0 0 10px;font-size:11px;color:#6b7280" }, pkg.businessName));
    var sumRow = _el("div", { style: "display:flex;justify-content:space-between;align-items:baseline" });
    sumRow.appendChild(_el("span", { style: "font-size:12px;color:#6b7280" }, _fmt(pkg.originalAmount, pkg.originalCurrency)));
    sumRow.appendChild(_el("span", { style: "font-size:20px;font-weight:800;color:#0d9488;letter-spacing:-0.03em" }, _fmt(pkg.chargeAmount, pkg.chargeCurrency)));
    sum.appendChild(sumRow);
    if (pkg.chargeNote) sum.appendChild(_el("p", { style: "margin:6px 0 0;font-size:10px;color:#9ca3af;line-height:1.4" }, pkg.chargeNote));
    body.appendChild(sum);

    // Card number
    var nw = _el("div", { style: "margin-bottom:14px" });
    nw.appendChild(_el("label", { class: "__bw_lbl__" }, "Card Number"));
    nw.appendChild(_el("div", { id: "__bw_ccnumber__", class: "__bw_hf__" }));
    body.appendChild(nw);

    // Expiry + CVV
    var g2 = _el("div", { class: "__bw_g2__" });
    var ew = _el("div"); ew.appendChild(_el("label", { class: "__bw_lbl__" }, "Expiry")); ew.appendChild(_el("div", { id: "__bw_ccexp__", class: "__bw_hf__" }));
    var cw = _el("div"); cw.appendChild(_el("label", { class: "__bw_lbl__" }, "CVV"));    cw.appendChild(_el("div", { id: "__bw_cvv__",    class: "__bw_hf__" }));
    g2.appendChild(ew); g2.appendChild(cw);
    body.appendChild(g2);

    // Error banner
    var errEl = _el("div", { class: "__bw_err__", id: "__bw_err__" });
    body.appendChild(errEl);

    // Footer
    var foot   = _el("div", { class: "__bw_foot__" });
    var payBtn = _el("button", { class: "__bw_btn__", id: "__bw_paybtn__", type: "button" }, "Pay " + _fmt(pkg.chargeAmount, pkg.chargeCurrency));
    payBtn.onclick = function () {
      payBtn.disabled = true;
      payBtn.textContent = "Processing…";
      errEl.style.display = "none";
      window.CollectJS.startPaymentRequest();
    };
    foot.appendChild(payBtn);
    foot.appendChild(_el("p", { style: "margin:10px 0 0;font-size:11px;color:#9ca3af;text-align:center" }, "🔒 NMI — PCI Level 1 certified"));

    // Assemble
    box.appendChild(head); box.appendChild(body); box.appendChild(foot);
    wrap.appendChild(box);
    document.body.appendChild(wrap);

    // Configure Collect.js after DOM renders
    setTimeout(function () {
      window.CollectJS.configure({
        variant:        "inline",
        styleSniffer:   false,
        invalidCss:     { color: "#dc2626" },
        validCss:       { color: "#16a34a" },
        placeholderCss: { color: "#9ca3af" },
        fields: {
          ccnumber: { selector: "#__bw_ccnumber__", title: "Card Number", placeholder: "•••• •••• •••• ••••" },
          ccexp:    { selector: "#__bw_ccexp__",    title: "Expiry",      placeholder: "MM / YY" },
          cvv:      { selector: "#__bw_cvv__",      title: "CVV",         placeholder: "•••" },
        },
        callback: function (token) { _charge(pkg, token.token, cfg, resolve, reject); },
      });
    }, 120);
  }

  function _destroyDialog() {
    var w = document.getElementById("__bw_wrap__");
    if (w) w.parentNode.removeChild(w);
    var s = document.getElementById("__bw_ds__");
    if (s) s.parentNode.removeChild(s);
  }

  function _setDialogState(state, msg) {
    var btn = document.getElementById("__bw_paybtn__");
    var err = document.getElementById("__bw_err__");
    if (state === "error") {
      if (btn) { btn.disabled = false; btn.textContent = "Try again"; }
      if (err) { err.textContent = msg || "Payment failed."; err.style.display = "block"; }
    } else if (state === "success") {
      var box = document.getElementById("__bw_box__");
      if (!box) return;
      box.innerHTML =
        '<div class="__bw_head__" style="border:none;padding-bottom:8px;justify-content:flex-end">' +
        '  <button class="__bw_x__" onclick="(function(){var w=document.getElementById(\'__bw_wrap__\');if(w)w.parentNode.removeChild(w);var s=document.getElementById(\'__bw_ds__\');if(s)s.parentNode.removeChild(s)})()">&#x2715;</button>' +
        '</div>' +
        '<div style="text-align:center;padding:8px 24px 32px">' +
        '  <div style="width:60px;height:60px;background:#dcfce7;border-radius:50%;display:flex;align-items:center;justify-content:center;margin:0 auto 16px;font-size:28px;color:#16a34a">&#10003;</div>' +
        '  <p style="margin:0 0 8px;font-size:20px;font-weight:800;color:#111827">Payment Successful!</p>' +
        '  <p style="margin:0;font-size:13px;color:#6b7280;line-height:1.5">' + (msg || "Your payment was processed.") + '</p>' +
        '  <p style="margin:20px 0 0;font-size:11px;color:#9ca3af">Secured by Bordawave</p>' +
        '</div>';
    }
  }

  // ── Charge via backend ──────────────────────────────────────────────────────

  // _charge receives resolve/reject so the promise settles when the card is charged.
  function _charge(pkg, paymentToken, cfg, resolve, reject) {
    var customer = cfg.customer || {};
    fetch(_API_BASE + "/checkout/charge", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sessionId:     pkg.sessionId,
        payment_token: paymentToken,
        chargeAmount:  pkg.chargeAmount,
        customerEmail: customer.email || "",
        customerName:  customer.name  || "",
      }),
    })
      .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, data: d }; }); })
      .then(function (result) {
        if (result.ok && result.data.success) {
          var successData = {
            transactionId: result.data.transactionId,
            amount:        pkg.originalAmount,
            currency:      pkg.originalCurrency,
            chargeAmount:  pkg.chargeAmount,
            chargeCurrency: pkg.chargeCurrency,
            title:         pkg.title,
          };
          _setDialogState("success", "Payment of " + _fmt(pkg.originalAmount, pkg.originalCurrency) + " processed successfully.");
          if (typeof cfg.onSuccess === "function") cfg.onSuccess(successData);
          resolve(successData);
        } else {
          var msg = (result.data && result.data.error) || "Card charge failed. Please try again.";
          _setDialogState("error", msg);
          if (typeof cfg.onError === "function") cfg.onError(msg);
          reject(new Error(msg));
        }
      })
      .catch(function (err) {
        var msg = (err && err.message) || "Network error. Please try again.";
        _setDialogState("error", msg);
        if (typeof cfg.onError === "function") cfg.onError(msg);
        reject(new Error(msg));
      });
  }

  // ── Main — returns a Promise ─────────────────────────────────────────────────
  //
  // Usage (promise):
  //   BordawaveCheckout.open({ ... })
  //     .then(function(data) { console.log("paid", data.transactionId); })
  //     .catch(function(err) { console.error(err.message); });
  //
  // Usage (async/await):
  //   const data = await BordawaveCheckout.open({ ... });
  //
  // Callbacks (onSuccess / onError) still fire too — both work simultaneously.

  function _open(cfg) {
    return new Promise(function (resolve, reject) {

      function _fail(msg) {
        if (typeof cfg.onError === "function") cfg.onError(msg);
        reject(new Error(msg));
      }

      try { _validate(cfg); }
      catch (e) { _fail(e.message); return; }

      _showLoader("Preparing checkout…");

      var payload = {
        checkoutKey: cfg.checkoutKey,
        appId:       cfg.appId,
        items:       cfg.items.map(function (i) { return { productId: i.productId, quantity: Number(i.quantity) }; }),
      };
      if (cfg.customer && typeof cfg.customer === "object") {
        payload.customer = { name: cfg.customer.name || undefined, email: cfg.customer.email || undefined };
      }

      fetch(_API_BASE + "/checkout/initiate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      })
        .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, data: d }; }); })
        .then(function (result) {
          _hideLoader();

          if (!result.ok) {
            _fail((result.data && result.data.error) || "Checkout failed.");
            return;
          }

          var pkg = result.data;

          // NGN → Flutterwave: resolve with checkout info right before redirect
          if (pkg.gateway === "flutterwave") {
            var flwData = { gateway: "flutterwave", checkoutUrl: pkg.checkoutUrl, title: pkg.summary && pkg.summary.title };
            if (typeof cfg.onSuccess === "function") cfg.onSuccess(flwData);
            resolve(flwData);
            window.location.href = pkg.checkoutUrl;
            return;
          }

          // NMI: pass resolve/reject into _charge so the promise settles on card result
          if (pkg.gateway === "nmi") {
            _showLoader("Loading secure payment form…");
            _loadCollectJs(pkg.nmiPublicKey, function (loadErr) {
              _hideLoader();
              if (loadErr) { _fail(loadErr.message); return; }
              // Patch callback to thread resolve/reject
              _showCardDialog(pkg, cfg, resolve, reject);
            });
            return;
          }

          _fail("Unsupported payment gateway.");
        })
        .catch(function (err) {
          _hideLoader();
          _fail((err && err.message) || "Network error.");
        });
    });
  }

  global.BordawaveCheckout = { open: _open };

})(typeof window !== "undefined" ? window : this);
