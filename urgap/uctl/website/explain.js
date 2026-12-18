/* urgap explainer - interactive figures for `uctl explain`. No dependencies. */
(function () {
  "use strict";

  /* ------------------------------------------------------------------ utils */

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const SVG_NS = "http://www.w3.org/2000/svg";
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function esc(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  }

  function svg(tag, attrs = {}, children = []) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v !== undefined && v !== null) el.setAttribute(k, v);
    }
    for (const c of [].concat(children)) {
      if (c === null || c === undefined) continue;
      el.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
    }
    return el;
  }

  function flash(el) {
    el.classList.remove("flash");
    void el.offsetWidth; // restart the animation
    el.classList.add("flash");
  }

  /* MD5 over the UTF-8 bytes of a string, identical to hashlib.md5(s.encode()). */
  const MD5_S = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
  const MD5_K = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) >>> 0);

  function md5(str) {
    const bytes = new TextEncoder().encode(str);
    const n = bytes.length;
    const blocks = ((n + 8) >> 6) + 1;
    const w = new Uint32Array(blocks * 16);
    for (let i = 0; i < n; i++) w[i >> 2] |= bytes[i] << ((i % 4) * 8);
    w[n >> 2] |= 0x80 << ((n % 4) * 8);
    w[blocks * 16 - 2] = (n * 8) >>> 0;
    w[blocks * 16 - 1] = Math.floor((n * 8) / 2 ** 32);
    let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
    for (let b = 0; b < blocks; b++) {
      let A = a0, B = b0, C = c0, D = d0;
      for (let i = 0; i < 64; i++) {
        let F, g;
        if (i < 16) { F = (B & C) | (~B & D); g = i; }
        else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) % 16; }
        else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) % 16; }
        else { F = C ^ (B | ~D); g = (7 * i) % 16; }
        F = (F + A + MD5_K[i] + w[b * 16 + g]) >>> 0;
        const s = MD5_S[(i >> 4) * 4 + (i % 4)];
        A = D; D = C; C = B;
        B = (B + ((F << s) | (F >>> (32 - s)))) >>> 0;
      }
      a0 = (a0 + A) >>> 0; b0 = (b0 + B) >>> 0; c0 = (c0 + C) >>> 0; d0 = (d0 + D) >>> 0;
    }
    return [a0, b0, c0, d0]
      .map((v) => [0, 8, 16, 24].map((sh) => ((v >>> sh) & 0xff).toString(16).padStart(2, "0")).join(""))
      .join("");
  }

  /* json.dumps(obj) as Python writes it: ", " and ": " separators, ensure_ascii. */
  function pyJson(v) {
    if (Array.isArray(v)) return "[" + v.map(pyJson).join(", ") + "]";
    if (typeof v === "number") return String(v);
    if (v === null) return "null";
    if (typeof v === "boolean") return v ? "true" : "false";
    let out = '"';
    for (const ch of String(v)) {
      const code = ch.codePointAt(0);
      if (ch === '"') out += '\\"';
      else if (ch === "\\") out += "\\\\";
      else if (ch === "\n") out += "\\n";
      else if (ch === "\r") out += "\\r";
      else if (ch === "\t") out += "\\t";
      else if (ch === "\b") out += "\\b";
      else if (ch === "\f") out += "\\f";
      else if (code < 0x20 || code > 0x7e) {
        for (let i = 0; i < ch.length; i++) out += "\\u" + ch.charCodeAt(i).toString(16).padStart(4, "0");
      } else out += ch;
    }
    return out + '"';
  }

  /* The parameter digest of URunDict._calculate_hash_for_params (rerun_only=True). */
  function paramDigest(params, ignored = []) {
    const pairs = Object.keys(params)
      .filter((k) => !ignored.includes(k))
      .sort()
      .map((k) => [k, params[k]]);
    const json = pyJson(pairs);
    return { json, hash: md5(json) };
  }

  /* UFileList.calculate_ucfs: hash over the sorted ucfs strings. */
  function inputDigest(ucfsList) {
    const sorted = [...ucfsList].sort();
    return { sorted, hash: md5(sorted.join("")) };
  }

  /* "Bowtie_1.3.1_w1_<p>/<i>_1_of_1.x" -> "Bowtie_1.3.1_w1_<p8>…/<i8>…" */
  function shortName(objectName) {
    const m = objectName.match(/^(.*_w\d+_)([0-9a-f]+)\/([0-9a-f]+)/);
    return m ? `${m[1]}${m[2].slice(0, 8)}…/${m[3].slice(0, 8)}…` : objectName;
  }

  /* -------------------------------------------------------- installation */

  let INSTALL = null;

  /* A page exported by export_static_site describes the build it came from. */
  function isSnapshot() {
    return Boolean(INSTALL && INSTALL.snapshot);
  }

  function where() {
    return isSnapshot() ? "this build" : "this installation";
  }

  async function loadInstallation() {
    try {
      const res = await fetch("api/installation.json", { cache: "no-store" });
      INSTALL = res.ok ? await res.json() : null;
    } catch (e) {
      INSTALL = null;
    }
    const set = (key, value) => $$(`[data-stat="${key}"]`).forEach((el) => { el.textContent = value; });
    if (!INSTALL) {
      ["version", "unodes", "umeta", "hash", "schemes"].forEach((k) => set(k, "n/a"));
    } else {
      set("version", INSTALL.version || "unknown");
      set("unodes", String(INSTALL.unodes.length));
      set("umeta", INSTALL.umeta || "n/a");
      set("hash", INSTALL.hash_algorithm || "md5");
      set("schemes", String(INSTALL.ufile_schemes.length));
    }
    $$("[data-where]").forEach((el) => { el.textContent = where(); });
    $("#snapshot-note").hidden = !isSnapshot();
    const docsUrl = INSTALL && INSTALL.docs_url;
    $$("[data-docs]").forEach((el) => {
      el.hidden = !docsUrl;
      const link = el.matches("a") ? el : el.querySelector("a");
      if (docsUrl && link) link.href = docsUrl;
    });
    if (isSnapshot()) {
      $("#ports-title").textContent = `Ports of the UNodes in urgap ${INSTALL.version || ""}`.trim();
      $("#served-by").innerHTML = "published with the documentation, run <code>uctl explain</code> for your own installation";
    }
    renderPorts();
    renderBackends();
    renderAnatomy();
    $("#bus-schemes").textContent = INSTALL && INSTALL.message_bus_schemes.length
      ? INSTALL.message_bus_schemes.join(", ")
      : INSTALL ? "none (install the cloud extra)" : "unknown";
    if (INSTALL && INSTALL.port_range) $("#port-start").textContent = INSTALL.port_range[0];
  }

  /* --------------------------------------------------------------- toc */

  function initToc() {
    const links = new Map($$(".toc a").map((a) => [a.getAttribute("href").slice(1), a]));
    const obs = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) {
            links.forEach((a) => a.classList.remove("active"));
            const a = links.get(e.target.id);
            if (a) a.classList.add("active");
          }
        }
      },
      { rootMargin: "-30% 0px -60% 0px" },
    );
    $$("main section").forEach((s) => obs.observe(s));
  }

  /* --------------------------------------------------- 01 architecture */

  const ARCH = {
    orchestrator: {
      color: "--infra",
      title: "Your pipeline / orchestrator",
      html: `<p>urgap does not schedule anything itself. Whatever drives your workflow calls <code>node.run(ufiles, urun_dict)</code>
        and hands the returned URIs to the next node. Since a <code>URunDict</code> serialises to JSON and files are plain URI strings,
        the same nodes run from a script, Prefect, Apache Beam, Nextflow, an AI agent over MCP or a message bus (helpers live in
        <code>urgap.uhelpers</code>). Each run belongs to a workflow id (<b>WID</b>) that groups everything it produced.</p>`,
    },
    inputs: {
      color: "--data",
      title: "Input UFiles",
      html: `<p>Inputs are a <code>UFileList</code> or simply URI strings, on any supported storage. A UFile is lazy: the bytes are only
        downloaded to the scratch disk when something touches <code>ufile.path</code>, and a UFileList can download in parallel.</p>
        <p>The node keeps only inputs whose <code>uftype</code> it accepts (<code>input_uftypes</code>), and their <b>ucfs</b> become part of
        the output names. See <a href="#ufile">section 02</a>.</p>`,
    },
    unode: {
      color: "--node",
      title: "UNode",
      html: `<p>The heart of urgap: a thin class that turns a standalone tool into a standardised node. <code>META_INFO</code> declares the
        tool versions, accepted and produced uftypes, and which parameters do not affect results. <code>preflight</code> builds the command
        line, <code>execute</code> (inherited) runs it, an optional <code>postflight</code> tidies up outputs.</p>
        <p>Everything else, from IO and naming to skipping, upload, metadata and tracing, is inherited from <code>UNodeBase</code>.
        Get one with <code>urgap.init_unode("Name:version")</code>; packages can add nodes via the <code>urgap.unodes</code> or
        <code>urgap.wrappers</code> namespace. See <a href="#write-unode">section 08</a>.</p>`,
    },
    outputs: {
      color: "--data",
      title: "Output UFiles",
      html: `<p>Outputs are named <i>before</i> the tool runs, from a digest of the resource, the result-affecting parameters and the
        input ucfs: <b>Provenance as Code</b> (<a href="#pac">section 03</a>). They are uploaded to <code>storage_base_uri</code> (or to
        the inputs' location when they all share one) and carry their own lineage graph in their tags.</p>`,
    },
    ufileio: {
      color: "--data",
      title: "UFile IO",
      html: `<p>One IO class per URI scheme, discovered from <code>urgap/ufile/io</code> by its <code>SCHEMA</code> attribute. It knows how to
        download to scratch, upload, check whether an object exists and read and write tags. Storage without native tags gets a JSON
        sidecar next to the file. The scheme in a URI picks the class, so switching clouds means changing a URI, not code.</p>`,
    },
    umeta: {
      color: "--meta",
      title: "UMeta",
      html: `<p>Run metadata that a file name cannot hold: the full <code>UTrace</code>, start time and duration of every execution
        (a duration of 0 marks a skipped run), input/output links and user metrics, all keyed by <b>PaC id</b> and <b>WID</b>.
        Choose the database with the <code>umeta</code> config key and query it with <code>uctl describe</code>.</p>`,
    },
    ucred: {
      color: "--param",
      title: "UCredentials",
      html: `<p>Secrets are looked up per credentials key <code>{scheme}://{host}</code>, so every storage location can have its own.
        A credential entry only says <i>where</i> the secret lives: environment variables (<code>env</code>), Azure Key Vault
        (<code>akv</code>), GCP Secret Manager (<code>gcp</code>) or <code>echo</code> for tests. Remote runs and message bus workers
        receive the credentials with their payload. Manage entries with <code>uctl set credentials</code>.</p>`,
    },
    utel: {
      color: "--infra",
      title: "UTelemetry",
      html: `<p>Every node run is wrapped in OpenTelemetry spans (<code>unode.run_local</code>, <code>unode.run_remote</code>) with the WID,
        the command line, the return code and the reasons why a run was executed or skipped as span events. Counters such as
        <code>urgap_node_execution</code> track volume. Export goes to the console, an OTLP collector or Azure Monitor.</p>`,
    },
  };

  function initArch() {
    const detail = $("#arch-detail");
    const select = (key) => {
      const d = ARCH[key];
      $$(".arch .box").forEach((b) => b.classList.toggle("selected", b.dataset.key === key));
      detail.querySelector(".bar").style.background = `var(${d.color})`;
      detail.lastElementChild.innerHTML = `<h4>${d.title}</h4>${d.html}`;
    };
    $$(".arch .box").forEach((b) => {
      b.setAttribute("tabindex", "0");
      b.setAttribute("role", "button");
      b.addEventListener("click", () => select(b.dataset.key));
      b.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); select(b.dataset.key); } });
    });
    select("unode");
  }

  /* ---------------------------------------------- 02 UFile anatomy */

  const URI_PRESETS = [
    ["Azure Blob", "azure://account-a.example.com/container?uftype=.any.csv#experiment_42/data.csv"],
    ["HTTPS", "https://raw.githubusercontent.com/mwaskom/seaborn-data/master?uftype=.any.csv#iris.csv"],
    ["Google Cloud Storage", "gcs://my-gcp-bucket/raw?uftype=.any.parquet#cohort_7/measurements.parquet"],
    ["Local file", "file:///Users/me/data?uftype=.any.tsv&md5=9b2d6c1a4f0e8d7c3b5a1f2e4d6c8b0a#plates/plate_01.tsv"],
  ];

  const SCHEME_INFO = {
    file: "local file system",
    https: "HTTP(S), read-only",
    azure: "Azure Blob Storage",
    "az-dl": "Azure Data Lake Gen2",
    "az-smb": "Azure file share",
    gcs: "Google Cloud Storage",
    smb: "Samba / SMB share",
    github: "GitHub repository",
    git: "git repository",
  };

  function parseUri(u) {
    const m = u.trim().match(/^([a-zA-Z][\w+.-]*):\/\/([^?#]*)(\?[^#]*)?(?:#(.*))?$/);
    if (!m) return null;
    const query = m[3] ? m[3].slice(1) : "";
    const tags = {};
    query.split("&").filter(Boolean).forEach((kv) => {
      const [k, ...rest] = kv.split("=");
      tags[k] = rest.join("=");
    });
    return { scheme: m[1], location: m[2], query, tags, fragment: m[4] || "" };
  }

  function schemeAvailability(scheme) {
    if (!INSTALL) return "";
    return INSTALL.ufile_schemes.includes(scheme)
      ? `<span class="c-data">✓ available here</span>`
      : `<span class="c-node">✗ not available in ${where()}</span>`;
  }

  function part(cls, text) {
    return `<span class="u-${cls}${text ? "" : " u-empty"}">${esc(text || "∅")}</span>`;
  }

  function card(color, title, value, desc) {
    return `<div class="part" style="border-top-color:var(${color})">
      <div class="pt" style="color:var(${color})">${title}</div>
      <div class="pv">${value}</div><div class="pd">${desc}</div></div>`;
  }

  function renderAnatomy() {
    const input = $("#uri-input");
    const p = parseUri(input.value);
    const out = $("#uri-anatomy");
    if (!p) {
      out.innerHTML = `<div class="callout">Not a URI of the form <code>scheme://location?query#object_name</code>.</div>`;
      $("#ucfs-box").innerHTML = "";
      return;
    }
    const tags = Object.entries(p.tags);
    const tagList = tags.length
      ? tags.map(([k, v]) => `<span class="mono">${esc(k)}</span> = <span class="mono">${esc(v.length > 18 ? v.slice(0, 16) + "…" : v)}</span>`).join("<br>")
      : `<span class="muted">none</span>`;
    out.innerHTML =
      `<div class="uri-line">${part("scheme", p.scheme)}<span class="u-sep">://</span>${part("loc", p.location)}` +
      `${p.query ? part("query", "?" + p.query) : ""}<span class="u-sep">#</span>${part("obj", p.fragment)}</div>` +
      `<div class="parts">` +
      card("--infra", "① scheme", esc(p.scheme), `Selects the IO backend: ${esc(SCHEME_INFO[p.scheme] || "unknown backend")}. ${schemeAvailability(p.scheme)}`) +
      card("--infra", "② location", esc(p.location || "∅"), "The storage base URI: where the bytes live. Not part of the identity.") +
      card("--meta", "③ query → tags", tagList, "Metadata such as the <code>uftype</code> (the file type namespace nodes accept) and the content hash.") +
      card("--data", "④ object name", esc(p.fragment || "∅"), "The identity, may contain folders. For node outputs urgap chooses it, see section 03.") +
      `</div>`;

    const algo = (INSTALL && INSTALL.hash_algorithm) || "md5";
    const fromTag = p.tags[algo] || p.tags.hash;
    const contentHash = fromTag || md5("example content of " + p.fragment);
    $("#ucfs-box").innerHTML = `<span class="c-data" style="font-weight:700">${esc(p.fragment || "∅")}</span>
      <span class="c-muted">@</span><span>${esc(contentHash)}</span>
      <span class="small muted" style="font-family:var(--sans)">(${fromTag ? `from the <code>${esc(algo)}</code> tag` : `example ${esc(algo)} of the content`})</span>`;
    renderRebase();
  }

  function initAnatomy() {
    const presets = $("#uri-presets");
    const input = $("#uri-input");
    URI_PRESETS.forEach(([label, uri], i) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "chip" + (i === 0 ? " on" : "");
      b.textContent = label;
      b.addEventListener("click", () => {
        $$("button", presets).forEach((x) => x.classList.remove("on"));
        b.classList.add("on");
        input.value = uri;
        renderAnatomy();
      });
      presets.appendChild(b);
    });
    input.value = URI_PRESETS[0][1];
    input.addEventListener("input", () => {
      $$("button", presets).forEach((x) => x.classList.remove("on"));
      renderAnatomy();
    });
    initRebase();
    renderAnatomy();
  }

  /* rebase demo */
  const STORES = [
    { name: "Azure Blob · account A", base: "azure://account-a.example.com/container" },
    { name: "Azure Blob · account B", base: "azure://account-b.example.com/container" },
    { name: "Google Cloud Storage", base: "gcs://my-gcp-bucket/archive" },
    { name: "Local disk", base: "file:///Users/me/Desktop" },
  ];
  const rebaseState = { copies: new Set([0]), last: null };

  function initRebase() {
    const wrap = $("#stores");
    STORES.forEach((s, i) => {
      const d = document.createElement("div");
      d.className = "store";
      d.tabIndex = 0;
      d.setAttribute("role", "button");
      d.innerHTML = `<div class="name">${esc(s.name)}</div><div class="uri">${esc(s.base)}</div><div class="slot"></div>`;
      const act = () => {
        if (i === 0) return;
        rebaseState.copies.add(i);
        rebaseState.last = i;
        renderRebase(true);
      };
      d.addEventListener("click", act);
      d.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); act(); } });
      wrap.appendChild(d);
    });
    const reset = document.createElement("button");
    reset.type = "button";
    reset.textContent = "Reset copies";
    reset.className = "chip";
    reset.style.marginTop = "8px";
    reset.addEventListener("click", () => { rebaseState.copies = new Set([0]); rebaseState.last = null; renderRebase(); });
    wrap.after(reset);
  }

  function renderRebase(animate = false) {
    const p = parseUri($("#uri-input").value);
    const obj = (p && p.fragment) || "experiment_42/data.csv";
    const uftype = (p && p.tags.uftype) || ".any.csv";
    const algo = (INSTALL && INSTALL.hash_algorithm) || "md5";
    const hash = (p && (p.tags[algo] || p.tags.hash)) || md5("example content of " + obj);
    const ucfs = `${obj}@${hash}`;
    $$("#stores .store").forEach((el, i) => {
      el.classList.toggle("active", rebaseState.copies.has(i));
      const slot = el.querySelector(".slot");
      if (rebaseState.copies.has(i)) {
        const isNew = animate && rebaseState.last === i;
        if (isNew || !slot.firstChild) {
          slot.innerHTML = `<span class="filechip">▤ ${esc(obj.split("/").pop())}</span>`;
          if (!isNew) slot.firstChild.style.animation = "none";
        }
      } else {
        slot.innerHTML = i === 0 ? "" : `<span class="filechip ghost">click to rebase here</span>`;
      }
    });
    const src = STORES[0];
    const tgt = rebaseState.last !== null ? STORES[rebaseState.last] : null;
    const line = (s) => `<span class="hl">${esc(s.base)}</span>?uftype=${esc(uftype)}#<b>${esc(obj)}</b>`;
    $("#rebase-result").innerHTML = tgt
      ? `<div><span class="muted">source&nbsp;</span> ${line(src)}</div>
         <div><span class="muted">rebased</span> ${line(tgt)}</div>
         <div style="margin-top:6px;font-family:var(--sans);word-break:normal;line-height:1.6">ucfs of both: <span class="same">${esc(ucfs)}</span> → <b class="c-data">the same asset</b>
         (<code>UFile.__eq__</code> compares ucfs). The source is left untouched, the <code>uftype</code> tag survives,
         while dynamic tags such as hashes and <code>parent_*</code> are dropped (the hash is simply recomputed from the identical bytes). A rebase is a transfer, not a run, so nothing is written to UMeta.</div>`
      : `<div style="font-family:var(--sans)" class="muted">The file currently lives in <b>${esc(src.name)}</b>. Click another storage location.</div>`;
  }

  /* -------------------------------------------------- 03 PaC builder */

  const PAC_FILES = [
    { name: "hg38/index_mapping.bowtie_1_index_mapping.json", fixed: true },
    { name: "hg38/hg38.1.bowtie1.idx", fixed: true },
    { name: "hg38/hg38.2.bowtie1.idx", fixed: true },
    { name: "run_17/sample_A_L001.transcriptomics_fastq.gz", on: true },
    { name: "run_17/sample_A_L002.transcriptomics_fastq.gz", on: true },
    { name: "run_18/sample_B_L001.transcriptomics_fastq.gz", on: false },
  ].map((f) => ({ ...f, ucfs: `${f.name}@${md5("bytes of " + f.name)}` }));

  const pacState = { order: PAC_FILES.map((_, i) => i), stored: [], prev: {} };

  function pacCompute() {
    const w = $("#pac-wrapper").value;
    const params = { "-v": Number($("#pac-v").value), "-m": $("#pac-m").value, "--threads": Number($("#pac-threads").value) };
    const pd = paramDigest(params, ["--threads"]);
    const files = PAC_FILES.filter((f, i) => f.fixed || $(`#pac-in-${i}`).checked);
    const id = inputDigest(files.map((f) => f.ucfs));
    const nodeId = `Bowtie_1.3.1_w${w}`;
    const storage = $("#pac-storage").value;
    const uftype = ".bowtie1.align";
    const reads = files.filter((f) => f.name.endsWith(".transcriptomics_fastq.gz")).length;
    return { w, params, pd, id, nodeId, storage, uftype, reads, files,
      uri: `${storage}?uftype=${uftype}#${nodeId}_${pd.hash}/${id.hash}_1_of_1${uftype}` };
  }

  function renderPac() {
    const r = pacCompute();
    const name = $("#pac-name");
    name.innerHTML =
      `<span class="p-loc">${esc(r.storage)}?uftype=${r.uftype}#</span>` +
      `<span class="p-node" data-part="node">${esc(r.nodeId)}</span>_` +
      `<span class="p-param" data-part="param">${r.pd.hash}</span>/` +
      `<span class="p-data" data-part="data">${r.id.hash}</span>` +
      `<span class="p-suffix">_1_of_1${r.uftype}</span>`;
    const parts = { node: r.nodeId, param: r.pd.hash, data: r.id.hash };
    for (const [k, v] of Object.entries(parts)) {
      if (pacState.prev[k] !== undefined && pacState.prev[k] !== v) flash($(`[data-part="${k}"]`, name));
    }
    pacState.prev = parts;

    $("#pac-f-node").innerHTML = `unode_full_identifier "Bowtie:1.3.1" with ":" → "_", then "_w" + wrapper_version major`;
    $("#pac-o-node").textContent = r.nodeId;
    $("#pac-f-param").innerHTML = `md5 of the sorted (key, value) pairs as JSON:<br>md5('${esc(r.pd.json)}')<br><s>--threads ${r.params["--threads"]}</s> is excluded`;
    $("#pac-o-param").textContent = r.pd.hash;
    $("#pac-f-data").innerHTML = `md5 over the ${r.id.sorted.length} input ucfs, sorted:<br>` +
      r.id.sorted.map((u) => { const [n, h] = u.split("@"); return `${esc(n)}@${h.slice(0, 8)}…`; }).join("<br>");
    $("#pac-o-data").textContent = r.id.hash;

    const verdict = $("#pac-verdict");
    if (r.reads === 0) {
      verdict.className = "verdict run";
      verdict.innerHTML = `<span class="icon">⚠</span><div>Bowtie needs at least one <code>.transcriptomics_fastq.gz</code>
        <div class="sub">input_uftypes declares min 1, max -1 (unbounded) for reads.</div></div>`;
    } else if (pacState.stored.includes(r.uri)) {
      verdict.className = "verdict skip";
      verdict.innerHTML = `<span class="icon">↷</span><div>This output already exists, urgap would <b>skip</b> the run
        <div class="sub">and simply return the existing file.</div></div>`;
    } else {
      verdict.className = "verdict run";
      verdict.innerHTML = `<span class="icon">▶</span><div>Not found at this location, urgap would <b>run</b> Bowtie
        <div class="sub">Existence is checked at the output location, so a different storage_base_uri also means a new run.</div></div>`;
    }
    $("#pac-run").disabled = r.reads === 0;
    $("#pac-history").innerHTML = pacState.stored.length
      ? `<div class="muted" style="font-family:var(--sans)">Outputs in storage:</div>` +
        pacState.stored.map((u) => `<div class="${u === r.uri ? "hit" : ""}">${esc(u.replace(/\?uftype=[^#]*#/, "#"))}</div>`).join("")
      : "";
  }

  function renderPacInputs() {
    const wrap = $("#pac-inputs");
    const checked = {};
    PAC_FILES.forEach((f, i) => { const el = $(`#pac-in-${i}`); checked[i] = el ? el.checked : !!f.on; });
    wrap.innerHTML = pacState.order.map((i) => {
      const f = PAC_FILES[i];
      return `<label><input type="checkbox" id="pac-in-${i}" ${f.fixed || checked[i] ? "checked" : ""} ${f.fixed ? "disabled" : ""}>
        <span><span class="c-data">${esc(f.name)}</span><br><span class="muted">@${f.ucfs.split("@")[1].slice(0, 12)}…</span></span></label>`;
    }).join("");
    $$("input", wrap).forEach((el) => el.addEventListener("change", renderPac));
  }

  function initPac() {
    renderPacInputs();
    ["#pac-wrapper", "#pac-v", "#pac-storage"].forEach((s) => $(s).addEventListener("change", renderPac));
    ["#pac-m", "#pac-threads"].forEach((s) => $(s).addEventListener("input", renderPac));
    $("#pac-shuffle").addEventListener("click", () => {
      const o = pacState.order;
      for (let i = o.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [o[i], o[j]] = [o[j], o[i]]; }
      renderPacInputs();
      renderPac();
    });
    $("#pac-run").addEventListener("click", () => {
      const r = pacCompute();
      if (!pacState.stored.includes(r.uri)) pacState.stored.unshift(r.uri);
      renderPac();
    });
    $("#pac-clear").addEventListener("click", () => { pacState.stored = []; renderPac(); });
    renderPac();
  }

  /* ------------------------------------------------ 04 run lifecycle */

  const FLOW_NODES = {
    call: { x: 115, y: 34, label: "node.run(ufiles, urun_dict)", sub: "UNodeBase.run" },
    checks: { x: 115, y: 102, label: "Copy URunDict, pre-checks", sub: "3rd-party tools, uftypes" },
    remote: { x: 115, y: 174, label: "remote_url set?", diamond: true },
    build: { x: 115, y: 250, label: "Build UTrace", sub: "filter by input_uftypes" },
    name: { x: 115, y: 318, label: "Name outputs (PaC)", sub: "before anything runs" },
    rerun: { x: 115, y: 392, label: "force or output missing?", diamond: true },
    pre: { x: 115, y: 468, label: "preflight", sub: "build command_list" },
    exec: { x: 115, y: 536, label: "execute", sub: "subprocess in scratch" },
    post: { x: 115, y: 604, label: "postflight + verify", sub: "outputs exist in scratch" },
    upload: { x: 115, y: 672, label: "Upload + lineage tags", sub: "parent_*, dot_str_*" },
    umeta: { x: 115, y: 740, label: "Record run in UMeta", sub: "UTrace, timings, links" },
    ret: { x: 115, y: 808, label: "Return UFileList", sub: "→ next node" },
    skip: { x: 360, y: 392, label: "Skip: adopt outputs", sub: "duration recorded as 0" },
    rpost: { x: 600, y: 174, label: "POST /v1/run", sub: "<remote_url>:<port>" },
    rserver: { x: 600, y: 250, label: "upi-server: node.run()", sub: "same flow, on the server" },
  };

  const FLOW_EDGES = [
    ["call", "checks"], ["checks", "remote"], ["remote", "build", "no"], ["build", "name"], ["name", "rerun"],
    ["rerun", "pre", "yes"], ["pre", "exec"], ["exec", "post"], ["post", "upload"], ["upload", "umeta"], ["umeta", "ret"],
    ["rerun", "skip", "no"], ["skip", "umeta"], ["remote", "rpost", "yes"], ["rpost", "rserver"], ["rserver", "ret"],
  ];

  const MAIN = ["call", "checks", "remote", "build", "name", "rerun", "pre", "exec", "post", "upload", "umeta", "ret"];
  const SCENARIOS = {
    fresh: { label: "New run", path: MAIN },
    exists: { label: "Outputs already exist", path: ["call", "checks", "remote", "build", "name", "rerun", "skip", "umeta", "ret"] },
    force: { label: "force=True", path: MAIN },
    remote: { label: "remote_url set", path: ["call", "checks", "remote", "rpost", "rserver", "ret"] },
  };

  const STEP_TEXT = {
    call: {
      title: "You call node.run()",
      html: `<p>You pass input files and a <code>URunDict</code>. It holds <code>parameters</code> for the tool, keyed by
        <code>Name:version</code>, and <code>unode_parameters</code> that tell urgap how to run: <code>storage_base_uri</code>,
        <code>remote_url</code>, <code>force</code>, <code>prefix</code> and more. The URunDict is deep-copied, so a run never changes your object.</p>`,
      where: "urgap/unode.py · UNodeBase.run",
    },
    checks: {
      title: "Pre-checks",
      html: `<p>Unless <code>skip_pre_checks</code> is set, urgap checks that required 3rd-party installations are present and that every
        uftype spec declares <code>min</code> and <code>max</code>. Keyword arguments passed to <code>run()</code> override
        <code>unode_parameters</code> for this call.</p>`,
      where: "urgap/unode.py · UNodeBase._pre_checks",
    },
    remote: {
      title: "Local or remote?",
      html: `<p>If <code>unode_parameters["remote_url"]</code> is set, a remote <code>upi-server</code> executes the node.
        Otherwise it runs in this process.</p>`,
      where: "urgap/unode.py · UNodeBase.run",
    },
    build: {
      title: "Build the UTrace",
      html: `<p>A <code>UTrace</code> bundles the URunDict, the input UFileList and the node's <code>META_INFO</code> for exactly this run.
        Inputs are flattened, de-duplicated and filtered by <code>input_uftypes</code>. The scratch folder is switched to
        <code>&lt;scratch&gt;/&lt;WID&gt;</code>.</p>`,
      where: "urgap/utrace.py · UTrace",
    },
    name: {
      title: "Name the outputs, before anything runs",
      html: `<p>For every declared output uftype urgap computes the URI:</p>
        <pre><code>&lt;storage_base_uri&gt;?uftype=&lt;t&gt;#
  <span class="c-node">&lt;Name_version&gt;_w&lt;major&gt;</span>_<span class="c-param">&lt;param digest&gt;</span>/
  <span class="c-data">&lt;input digest&gt;</span>_&lt;n&gt;_of_&lt;N&gt;&lt;t&gt;</code></pre>
        <p>Outputs with an open count start as <code>1_of_N</code>. <code>storage_base_uri</code> defaults to the inputs' location
        when they all share one. This is the <a href="#pac">PaC name</a>.</p>`,
      where: "urgap/utrace.py · UTrace.determine_output_files_stem",
    },
    rerun: {
      title: "Is a rerun required?",
      html: {
        fresh: `<p>urgap checks every expected output at its remote location. One is missing, so the reason
          <i>"Not all expected output file of type … exist."</i> is recorded and the node runs.</p>`,
        exists: `<p>urgap checks every expected output at its remote location. All of them exist, so there are no rerun reasons
          and nothing to compute.</p>`,
        force: `<p><code>unode_parameters["force"]</code> is <code>True</code>. The reason <i>"You used (the) Force!"</i> is recorded and
          the node runs whether or not outputs exist.</p>`,
      },
      extra: `<p class="small">Rerun reasons are also added as events to the OpenTelemetry span of the run.</p>`,
      where: "urgap/utrace.py · UTrace.evaluate_if_rerun_is_required",
    },
    skip: {
      title: "Skip: adopt the existing outputs",
      html: `<p>The outputs already in storage become the result, including dynamic <code>1_of_N</code> files found remotely.
        The run is recorded with a duration of 0, which is how UMeta and <code>UTrace.was_skipped</code> know nothing was computed.</p>`,
      where: "urgap/unode.py · UNodeBase._run_locally",
    },
    pre: {
      title: "preflight: build the command",
      html: `<p>The wrapper's <code>preflight</code> fills <code>utrace.urun_dict.command_list</code> from input paths, output paths and
        parameters. Touching <code>ufile.path</code> downloads an input to the scratch disk on demand; output paths point into scratch.</p>`,
      where: "e.g. urgap/unodes/filter_tabular_to_csv · preflight",
    },
    exec: {
      title: "execute: run the tool",
      html: `<p><code>UNodeBase.execute</code> runs <code>command_list</code> with <code>subprocess</code>, captures its output and checks
        the return code. Command line and return code are attached to the trace span. Wrappers rarely override this.</p>`,
      where: "urgap/unode.py · UNodeBase.execute",
    },
    post: {
      title: "postflight, then verify",
      html: `<p>An optional <code>postflight</code> moves or renames files that the tool wrote elsewhere. urgap then verifies that every
        expected output exists in scratch, failing loudly otherwise, and finalises dynamic counts, e.g. <code>1_of_N</code> → <code>1_of_3</code>.</p>`,
      where: "urgap/unode.py · UNodeBase.execute_rerun",
    },
    upload: {
      title: "Upload with lineage tags",
      html: `<p>Each output is uploaded to its PaC location. Its tags get the sorted object names of all ancestors (<code>parent_*</code>)
        and the merged lineage graph of all inputs plus this step (<code>dot_str_*</code>), next to <code>uftype</code> and the content hash.</p>`,
      where: "urgap/utrace.py · UTrace.upload_output_files",
    },
    umeta: {
      title: "Record the run in UMeta",
      html: `<p>The UTrace, the execution record (start time and duration) and input/output links are saved under
        <b>(PaC id, WID)</b>. Temporary files are removed when <code>remove_temporary_files</code> is set.
        Inspect it later with <code>uctl describe wid &lt;WID&gt;</code>.</p>`,
      where: "urgap/utrace.py · UTrace.save_umeta_information",
    },
    ret: {
      title: "Return the outputs",
      html: {
        default: `<p><code>run()</code> returns a <code>UFileList</code> of the outputs. Pass it straight on as <code>ufiles</code> of the
          next node. That is a pipeline.</p>`,
        remote: `<p>The server answers with a list of output URIs, which becomes a <code>UFileList</code> again. To the caller a remote run
          looks exactly like a local one.</p>`,
      },
      where: "urgap/unode.py · UNodeBase.run",
    },
    rpost: {
      title: "Send the run to the server",
      html: `<p>The client serialises <code>urun_dict</code>, the input URIs, the urgap config and the ingested credentials to JSON and
        POSTs them to <code>&lt;remote_url&gt;:&lt;port&gt;/v1/run</code>. The port is the node's slot in the port mapping, which is
        why client and server must run the same urgap version.</p>`,
      where: "urgap/unode.py · UNodeBase._run_remotely",
    },
    rserver: {
      title: "The server runs the node locally",
      html: `<p>The <code>upi-server</code> applies the config and credentials, clears <code>remote_url</code> and calls
        <code>node.run()</code> itself in a process pool. Naming, smart rerun, upload and UMeta all happen there, exactly as in the local path.</p>`,
      where: "urgap/uctl/run.py · create_app",
    },
  };

  const life = { scenario: "fresh", idx: 0, timer: null };

  const FLOW_W = 210, FLOW_BOX_H = 48, FLOW_DIA_H = 58;

  function flowBox(id, n) {
    const g = svg("g", { class: "step", "data-id": id, tabindex: 0, role: "button" });
    if (n.diamond) {
      const w = FLOW_W, h = FLOW_DIA_H;
      g.appendChild(svg("polygon", { points: `${n.x},${n.y - h / 2} ${n.x + w / 2},${n.y} ${n.x},${n.y + h / 2} ${n.x - w / 2},${n.y}` }));
      g.appendChild(svg("text", { x: n.x, y: n.y + 5, "text-anchor": "middle", "font-weight": 700 }, n.label));
    } else {
      const w = FLOW_W, h = FLOW_BOX_H;
      g.appendChild(svg("rect", { x: n.x - w / 2, y: n.y - h / 2, width: w, height: h, rx: 10 }));
      g.appendChild(svg("text", { x: n.x, y: n.y - 3, "text-anchor": "middle", "font-weight": 700 }, n.label));
      if (n.sub) g.appendChild(svg("text", { x: n.x, y: n.y + 15, "text-anchor": "middle", class: "mono" }, n.sub));
    }
    return g;
  }

  function flowEdgePath(a, b) {
    const A = FLOW_NODES[a], B = FLOW_NODES[b];
    const halfH = (n) => (n.diamond ? FLOW_DIA_H : FLOW_BOX_H) / 2;
    const halfW = FLOW_W / 2;
    if (A.x === B.x) return `M${A.x} ${A.y + halfH(A)} V${B.y - halfH(B) - 2}`;
    if (A.y === B.y) return `M${A.x + halfW} ${A.y} H${B.x - halfW - 2}`;
    // drop down the source column, then go left into the target's side
    return `M${A.x} ${A.y + halfH(A)} V${B.y} H${B.x + halfW + 2}`;
  }

  function initLifecycle() {
    const root = svg("svg", { viewBox: "0 0 712 836", role: "img", "aria-label": "unode.run flowchart" });
    root.appendChild(svg("defs", {}, [
      svg("marker", { id: "farr", viewBox: "0 0 10 10", refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: "auto-start-reverse" },
        [svg("path", { d: "M0,0 L10,5 L0,10 z", fill: "var(--muted)" })]),
    ]));
    for (const [a, b, label] of FLOW_EDGES) {
      const p = svg("path", { class: "edge", d: flowEdgePath(a, b), "marker-end": "url(#farr)", "data-edge": `${a}>${b}` });
      root.appendChild(p);
      if (label) {
        const A = FLOW_NODES[a], B = FLOW_NODES[b];
        const pos = A.x === B.x ? { x: A.x + 10, y: A.y + 46 } : { x: A.x + FLOW_W / 2 + 8, y: A.y - 8 };
        root.appendChild(svg("text", { class: "elabel", x: pos.x, y: pos.y }, label));
      }
    }
    for (const [id, n] of Object.entries(FLOW_NODES)) {
      const g = flowBox(id, n);
      const jump = () => {
        const path = SCENARIOS[life.scenario].path;
        let i = path.indexOf(id);
        if (i < 0) {
          // switch to a scenario that contains the step
          const s = Object.keys(SCENARIOS).find((k) => SCENARIOS[k].path.includes(id));
          life.scenario = s;
          renderScenarioChips();
          i = SCENARIOS[s].path.indexOf(id);
        }
        stopPlay();
        life.idx = i;
        renderLife();
      };
      g.addEventListener("click", jump);
      g.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); jump(); } });
      root.appendChild(g);
    }
    $("#life-figure").appendChild(root);

    renderScenarioChips();
    $("#life-prev").addEventListener("click", () => { stopPlay(); life.idx = Math.max(0, life.idx - 1); renderLife(); });
    $("#life-next").addEventListener("click", () => { stopPlay(); stepLife(); });
    $("#life-play").addEventListener("click", () => (life.timer ? stopPlay() : startPlay()));
    renderLife();
  }

  function renderScenarioChips() {
    const wrap = $("#life-scenarios");
    wrap.innerHTML = '<span class="small muted">Scenario:</span>';
    for (const [key, s] of Object.entries(SCENARIOS)) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "chip" + (key === life.scenario ? " on" : "");
      b.textContent = s.label;
      b.addEventListener("click", () => {
        stopPlay();
        life.scenario = key;
        life.idx = 0;
        renderScenarioChips();
        renderLife();
      });
      wrap.appendChild(b);
    }
  }

  function stepLife() {
    const n = SCENARIOS[life.scenario].path.length;
    if (life.idx < n - 1) life.idx++;
    else if (life.timer) stopPlay();
    renderLife();
  }

  function startPlay() {
    if (life.idx >= SCENARIOS[life.scenario].path.length - 1) life.idx = 0;
    renderLife();
    $("#life-play").textContent = "❚❚ Pause";
    life.timer = setInterval(stepLife, 1700);
  }

  function stopPlay() {
    if (life.timer) clearInterval(life.timer);
    life.timer = null;
    $("#life-play").textContent = "▶ Play";
  }

  function renderLife() {
    const path = SCENARIOS[life.scenario].path;
    const cur = path[life.idx];
    const done = new Set(path.slice(0, life.idx));
    $$("#life-figure .step").forEach((g) => {
      const id = g.dataset.id;
      g.classList.toggle("off", !path.includes(id));
      g.classList.toggle("done", done.has(id));
      g.classList.toggle("current", id === cur);
    });
    const onPath = new Set(path.slice(0, -1).map((id, i) => `${id}>${path[i + 1]}`));
    $$("#life-figure .edge").forEach((e) => {
      const key = e.dataset.edge;
      const [a, b] = key.split(">");
      e.classList.toggle("off", !onPath.has(key));
      e.classList.toggle("done", onPath.has(key) && done.has(b));
      e.classList.toggle("current", onPath.has(key) && b === cur);
    });
    const t = STEP_TEXT[cur];
    let html = t.html;
    if (typeof html === "object") html = html[life.scenario] || html.default || html.fresh;
    $("#life-card").innerHTML = `<div class="num">step ${life.idx + 1} of ${path.length} · ${esc(SCENARIOS[life.scenario].label)}</div>
      <h4>${t.title}</h4>${html}${t.extra || ""}<div class="where">📍 ${esc(t.where)}</div>`;
    $("#life-progress").style.width = `${((life.idx + 1) / path.length) * 100}%`;
    $("#life-prev").disabled = life.idx === 0;
  }

  /* ----------------------------------------------- 05 smart rerun DAG */

  const DAG_FILES = {
    reads: { x: 60, y: 70, label: "reads.fastq.gz", raw: true, version: 1 },
    genome: { x: 60, y: 290, label: "genome.fa", raw: true, version: 1 },
    trimmed: { x: 320, y: 70, label: "trimmed reads" },
    index: { x: 320, y: 290, label: "bowtie index" },
    qc: { x: 580, y: 70, label: "QC report" },
    aligned: { x: 580, y: 180, label: "alignment" },
    results: { x: 840, y: 180, label: "results.tar" },
  };

  const DAG_NODES = [
    { id: "cut", name: "CutAdapt:5.2", x: 190, y: 70, inputs: ["reads"], out: "trimmed", uftype: ".transcriptomics_fastq.gz",
      param: ["-q", [20, 25, 30]], threads: ["--cores", 4] },
    { id: "build", name: "BowtieBuild:1.3.1", x: 190, y: 290, inputs: ["genome"], out: "index", uftype: ".bowtie1.idx" },
    { id: "fastqc", name: "FastQC:0.12.1", x: 450, y: 70, inputs: ["trimmed"], out: "qc", uftype: ".fastqc.html",
      param: ["--kmers", [7, 8, 9]], threads: ["-t", 2] },
    { id: "bowtie", name: "Bowtie:1.3.1", x: 450, y: 180, inputs: ["trimmed", "index"], out: "aligned", uftype: ".bowtie1.align",
      param: ["-v", [2, 1, 0]], threads: ["--threads", 8] },
    { id: "tar", name: "CompressToTar:1.0.0", x: 710, y: 180, inputs: ["qc", "aligned"], out: "results", uftype: ".any.tar" },
  ];

  const dag = { choice: {}, threadMul: 1, store: new Set(), status: {}, running: false, computed: {} };
  DAG_NODES.forEach((n) => { dag.choice[n.id] = 0; });

  function dagCompute() {
    const ucfs = {};
    const names = {};
    for (const [id, f] of Object.entries(DAG_FILES)) {
      if (f.raw) {
        names[id] = `${f.label}${f.version > 1 ? ` (v${f.version})` : ""}`;
        ucfs[id] = `${f.label}@${md5(`${f.label} content v${f.version}`)}`;
      }
    }
    const nodes = {};
    for (const n of DAG_NODES) {
      const params = {};
      if (n.param) params[n.param[0]] = n.param[1][dag.choice[n.id]];
      if (n.threads) params[n.threads[0]] = n.threads[1] * dag.threadMul;
      const pd = paramDigest(params, n.threads ? [n.threads[0]] : []);
      const id = inputDigest(n.inputs.map((i) => ucfs[i]));
      const stem = `${n.name.replace(":", "_")}_w1_${pd.hash}/${id.hash}`;
      const objectName = `${stem}_1_of_1${n.uftype}`;
      names[n.out] = objectName;
      ucfs[n.out] = `${objectName}@${md5("content of " + objectName)}`;
      nodes[n.id] = { params, pd, id, objectName, exists: dag.store.has(objectName) };
    }
    dag.computed = { ucfs, names, nodes };
    return dag.computed;
  }

  function filePath(x, y) {
    const w = 30, h = 38, l = x - w / 2, t = y - h / 2 - 8;
    return `M${l} ${t} H${l + w - 9} L${l + w} ${t + 9} V${t + h} H${l} Z M${l + w - 9} ${t} V${t + 9} H${l + w}`;
  }

  function initDag() {
    const root = svg("svg", { viewBox: "0 0 900 340", role: "img", "aria-label": "sequencing pipeline" });
    root.appendChild(svg("defs", {}, [
      svg("marker", { id: "darr", viewBox: "0 0 10 10", refX: 9, refY: 5, markerWidth: 6, markerHeight: 6, orient: "auto-start-reverse" },
        [svg("path", { d: "M0,0 L10,5 L0,10 z", fill: "var(--muted)" })]),
    ]));
    const edgeLayer = svg("g");
    root.appendChild(edgeLayer);
    const edge = (x1, y1, x2, y2, key) => {
      const mx = (x1 + x2) / 2;
      edgeLayer.appendChild(svg("path", { class: "dedge", d: `M${x1} ${y1} C${mx} ${y1} ${mx} ${y2} ${x2} ${y2}`, "marker-end": "url(#darr)", "data-key": key }));
    };
    for (const n of DAG_NODES) {
      for (const i of n.inputs) {
        const f = DAG_FILES[i];
        edge(f.x + 18, f.y - 8, n.x - 77, n.y, `${i}>${n.id}`);
      }
      const o = DAG_FILES[n.out];
      edge(n.x + 75, n.y, o.x - 19, o.y - 8, `${n.id}>${n.out}`);
    }
    for (const n of DAG_NODES) {
      const g = svg("g", { class: "pnode", "data-id": n.id, tabindex: 0, role: "button" });
      g.appendChild(svg("rect", { x: n.x - 75, y: n.y - 34, width: 150, height: 68, rx: 10 }));
      g.appendChild(svg("text", { class: "nm", x: n.x, y: n.y - 14, "text-anchor": "middle" }, n.name));
      g.appendChild(svg("text", { class: "pv", x: n.x, y: n.y + 4, "text-anchor": "middle" }));
      g.appendChild(svg("text", { class: "st", x: n.x, y: n.y + 23, "text-anchor": "middle" }));
      const act = () => dagClickNode(n);
      g.addEventListener("click", act);
      g.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); act(); } });
      root.appendChild(g);
    }
    for (const [id, f] of Object.entries(DAG_FILES)) {
      const g = svg("g", { class: "fnode" + (f.raw ? " raw" : ""), "data-id": id, tabindex: 0 });
      g.appendChild(svg("path", { d: filePath(f.x, f.y) }));
      g.appendChild(svg("text", { class: "nm", x: f.x, y: f.y + 28, "text-anchor": "middle" }, f.label));
      g.appendChild(svg("text", { class: "hs", x: f.x, y: f.y + 42, "text-anchor": "middle" }));
      g.addEventListener("mouseenter", () => showLineage(id));
      g.addEventListener("focus", () => showLineage(id));
      g.addEventListener("mouseleave", hideLineage);
      g.addEventListener("blur", hideLineage);
      if (f.raw) {
        g.style.cursor = "pointer";
        g.setAttribute("role", "button");
        const act = () => {
          if (dag.running) return;
          f.version = f.version === 1 ? 2 : 1;
          dagLog(`<span class="info">● ${esc(f.label)} now has ${f.version === 1 ? "its original" : "new"} content, so its ucfs changed</span>`);
          renderDag();
          showLineage(id);
        };
        g.addEventListener("click", act);
        g.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); act(); } });
      }
      root.appendChild(g);
    }
    $("#dag-figure").appendChild(root);

    $("#dag-run").addEventListener("click", runDag);
    $("#dag-threads").addEventListener("click", () => {
      if (dag.running) return;
      dag.threadMul *= 2;
      dagLog(`<span class="info">● thread counts doubled (--cores, -t, --threads): these are parameters_not_triggering_rerun, no output name changed</span>`);
      renderDag();
    });
    $("#dag-reset").addEventListener("click", () => {
      if (dag.running) return;
      dag.store.clear();
      dag.status = {};
      dagLog(`<span class="info">● storage emptied</span>`);
      renderDag();
    });
    dagLog(`<span class="info">● storage is empty. Press "Run pipeline".</span>`);
    renderDag();
  }

  function dagClickNode(n) {
    if (dag.running) return;
    if (!n.param) {
      dagLog(`<span class="info">● ${esc(n.name)} has no result-affecting parameter in this demo. Change its inputs instead.</span>`);
      return;
    }
    dag.choice[n.id] = (dag.choice[n.id] + 1) % n.param[1].length;
    dagLog(`<span class="info">● ${esc(n.name)}: ${esc(n.param[0])} ${n.param[1][dag.choice[n.id]]}</span>`);
    renderDag();
  }

  function dagLog(html) {
    const log = $("#dag-log");
    const d = document.createElement("div");
    d.innerHTML = html;
    log.appendChild(d);
    log.scrollTop = log.scrollHeight;
  }

  function renderDag() {
    const c = dagCompute();
    for (const n of DAG_NODES) {
      const g = $(`#dag-figure .pnode[data-id="${n.id}"]`);
      const info = c.nodes[n.id];
      const bits = [];
      if (n.param) bits.push(`${n.param[0]} ${info.params[n.param[0]]}`);
      if (n.threads) bits.push(`${n.threads[0]} ${info.params[n.threads[0]]}`);
      $(".pv", g).textContent = bits.join("  ") || "no parameters";
      const st = dag.status[n.id];
      g.classList.toggle("ran", st === "ran" && info.exists);
      g.classList.toggle("skipped", st === "skipped" && info.exists);
      g.classList.toggle("dirty", !info.exists && dag.store.size > 0);
      $(".st", g).textContent = !info.exists
        ? dag.store.size > 0 ? "will run" : ""
        : st === "ran" ? "▶ ran" : st === "skipped" ? "↷ skipped" : "✓ outputs exist";
    }
    for (const [id, f] of Object.entries(DAG_FILES)) {
      const g = $(`#dag-figure .fnode[data-id="${id}"]`);
      if (f.raw) {
        $(".nm", g).textContent = f.label + (f.version > 1 ? " v2" : "");
        $(".hs", g).textContent = "@" + c.ucfs[id].split("@")[1].slice(0, 8);
      } else {
        const exists = dag.store.has(c.names[id]);
        g.classList.toggle("pending", !exists);
        const stem = c.names[id].split("_w1_")[1];
        $(".hs", g).textContent = exists ? stem.slice(0, 6) + "/" + stem.split("/")[1].slice(0, 6) : "not in storage";
      }
    }
    const ran = Object.values(dag.status).filter((s) => s === "ran").length;
    const skipped = Object.values(dag.status).filter((s) => s === "skipped").length;
    $("#dag-counter").innerHTML = `<span><span class="badge ran">ran</span> <b>${ran}</b></span>
      <span><span class="badge skipped">skipped</span> <b>${skipped}</b></span>
      <span class="muted">outputs in storage: <b>${dag.store.size}</b></span>`;
  }

  async function runDag() {
    if (dag.running) return;
    dag.running = true;
    $("#dag-run").disabled = true;
    dag.status = {};
    renderDag();
    dagLog(`<span class="info">● new workflow run</span>`);
    for (const n of DAG_NODES) {
      const g = $(`#dag-figure .pnode[data-id="${n.id}"]`);
      const ins = n.inputs.map((i) => $(`#dag-figure .dedge[data-key="${i}>${n.id}"]`));
      g.classList.add("running");
      ins.forEach((e) => e.classList.add("active"));
      await sleep(520);
      const c = dagCompute();
      const info = c.nodes[n.id];
      if (dag.store.has(info.objectName)) {
        dag.status[n.id] = "skipped";
        dagLog(`<span class="skipped">↷ skipped ${esc(n.name)}: ${esc(shortName(info.objectName))} exists</span>`);
      } else {
        dag.status[n.id] = "ran";
        dag.store.add(info.objectName);
        dagLog(`<span class="ran">▶ ran ${esc(n.name)} → ${esc(shortName(info.objectName))}</span>`);
        const fg = $(`#dag-figure .fnode[data-id="${n.out}"]`);
        fg.classList.remove("fresh");
        void fg.getBBox();
        fg.classList.add("fresh");
      }
      g.classList.remove("running");
      ins.forEach((e) => e.classList.remove("active"));
      renderDag();
    }
    const ran = Object.values(dag.status).filter((s) => s === "ran").length;
    dagLog(`<span class="info">● done: ${ran} of ${DAG_NODES.length} nodes executed</span>`);
    dag.running = false;
    $("#dag-run").disabled = false;
  }

  function ancestors(fileId) {
    const files = new Set([fileId]);
    const nodes = new Set();
    const edges = new Set();
    const walk = (f) => {
      const producer = DAG_NODES.find((n) => n.out === f);
      if (!producer) return;
      nodes.add(producer.id);
      edges.add(`${producer.id}>${f}`);
      for (const i of producer.inputs) {
        edges.add(`${i}>${producer.id}`);
        files.add(i);
        walk(i);
      }
    };
    walk(fileId);
    return { files, nodes, edges };
  }

  function showLineage(fileId) {
    const a = ancestors(fileId);
    const fig = $("#dag-figure");
    fig.classList.add("lineage");
    $$(".fnode", fig).forEach((g) => g.classList.toggle("lin", a.files.has(g.dataset.id)));
    $$(".pnode", fig).forEach((g) => g.classList.toggle("lin", a.nodes.has(g.dataset.id)));
    $$(".dedge", fig).forEach((e) => e.classList.toggle("lin", a.edges.has(e.dataset.key)));
    const c = dag.computed;
    const f = DAG_FILES[fileId];
    const parents = [...a.files].filter((x) => x !== fileId).map((x) => c.names[x]).sort();
    const panel = $("#dag-lineage");
    if (f.raw) {
      panel.innerHTML = `<b>${esc(f.label)}</b> is a raw input. Its identity is its ucfs:<br><span class="mono">${esc(c.ucfs[fileId])}</span>`;
      return;
    }
    panel.innerHTML = `<b>${esc(f.label)}</b> <span class="small">${dag.store.has(c.names[fileId]) ? "" : "(not produced yet)"}</span><br><span class="mono small" style="word-break:break-all">${esc(c.names[fileId])}</span>
      <div style="margin-top:6px"><b>parent_*</b> tags: ${parents.length} ancestor object names<br>
      <span class="mono small">${parents.map((p) => esc(shortName(p))).join("<br>")}</span></div>
      <div style="margin-top:6px"><b>dot_str_*</b> tags: a graph of ${a.files.size} files and ${a.nodes.size} node runs (keyed by PaC id) with ${a.edges.size} edges.</div>`;
  }

  function hideLineage() {
    const fig = $("#dag-figure");
    fig.classList.remove("lineage");
    $$(".lin", fig).forEach((g) => g.classList.remove("lin"));
  }

  /* ------------------------------------------------ 06 execution tabs */

  function initTabs() {
    const tabs = $$("#mode-tabs button");
    tabs.forEach((b) => b.addEventListener("click", () => {
      tabs.forEach((x) => { x.classList.toggle("on", x === b); x.setAttribute("aria-selected", x === b); });
      $$(".tabpanel").forEach((p) => p.classList.toggle("on", p.dataset.panel === b.dataset.tab));
    }));
    $("#port-filter").addEventListener("input", renderPorts);
  }

  function renderPorts() {
    const tbody = $("#port-table tbody");
    if (!INSTALL) {
      tbody.innerHTML = `<tr><td colspan="3" class="muted">Installation details are only available when the page is served by <code>uctl explain</code>.</td></tr>`;
      return;
    }
    const q = $("#port-filter").value.trim().toLowerCase();
    const rows = [];
    for (const n of INSTALL.unodes) {
      if (q && !n.name.toLowerCase().includes(q)) continue;
      for (const v of n.versions) {
        rows.push(`<tr><td>${esc(n.name)}</td><td class="mono">${esc(v.version)}</td><td class="mono">${v.port ?? "–"}</td></tr>`);
      }
    }
    tbody.innerHTML = rows.join("") || `<tr><td colspan="3" class="muted">No matching UNodes.</td></tr>`;
  }

  /* ---------------------------------------------------- 07 backends */

  const BACKENDS = [
    { key: "ufile_schemes", title: "UFile IO", color: "--data", what: "Move bytes and tags for one URI scheme.",
      where: "urgap/ufile/io · SCHEMA", known: ["file", "https", "azure", "az-dl", "az-smb", "gcs", "smb", "github", "git"] },
    { key: "umeta_interfaces", title: "UMeta", color: "--meta", what: "Persist UTraces, execution records and links. Picked by the umeta config key.",
      where: "urgap/umeta/io", known: ["sqlite3", "postgresql", "gcpsql"] },
    { key: "credential_schemes", title: "UCredentials", color: "--param", what: "Fetch the secret behind a credentials key.",
      where: "urgap/ucredentials/io · SCHEME", known: ["env", "akv", "gcp", "echo"] },
    { key: "message_bus_schemes", title: "UMessageBus", color: "--infra", what: "Pull work and publish completions for workers.",
      where: "urgap/umessagebus/io · SCHEMA", known: ["azure-servicebus", "gcp-pubsub"] },
  ];

  function renderBackends() {
    $("#backend-grid").innerHTML = BACKENDS.map((b) => {
      const avail = INSTALL ? INSTALL[b.key] || [] : null;
      const all = [...b.known, ...(avail || []).filter((s) => !b.known.includes(s))];
      const chips = all.map((s) => {
        let cls = "scheme";
        let title = "";
        if (avail) {
          if (!b.known.includes(s)) { cls += " extra"; title = "discovered third-party backend"; }
          else if (avail.includes(s)) cls += " on";
          else { cls += " off"; title = "not available, needs an extra"; }
        }
        const configured = b.key === "umeta_interfaces" && INSTALL && INSTALL.umeta === s ? " ★" : "";
        return `<span class="${cls}" title="${title}">${esc(s)}${configured}</span>`;
      }).join("");
      return `<div class="backend" style="border-top:4px solid var(${b.color})">
        <div class="h" style="color:var(${b.color})">${b.title}</div>
        <div class="what">${b.what}</div>
        <div class="where">${b.where}</div>
        <div class="chips">${chips}</div></div>`;
    }).join("") + (INSTALL && INSTALL.umeta ? `<p class="small muted" style="grid-column:1/-1;margin:0">★ the UMeta interface configured on ${where()}.</p>` : "");
  }

  /* ---------------------------------------------- 08 annotated code */

  const CODE = [
    "import urgap",
    "",
    "",
    "class FilterTabularToCSV(urgap.unode.UNodeBase):",
    '    """Filter and merge tabular files with a polars query."""',
    "",
    "    META_INFO = {",
    '        "name": "FilterTabularToCSV",',
    '        "wrapper_version": {"major": 1, "minor": 0, "patch": 0},',
    '        "versions": [',
    '            {"version": "1.0.0", "exe_path": "FilterTabular/1_0_0/filter_tabular.py"},',
    '            {"version": "2.0.0", "exe_path": "FilterTabular/2_0_0/filter_tabular.py"},',
    "        ],",
    '        "parameters_not_triggering_rerun": [],',
    '        "input_uftypes": {',
    '            urgap.uftypes.any.TABULAR: {"min": 1, "max": -1},',
    "        },",
    '        "output_uftypes": {',
    '            urgap.uftypes.any.CSV: {"min": 1, "max": 1},',
    "        },",
    '        "engine": None,',
    '        "engine_type": ("io",),',
    '        "citation": "Urgap team (2021)",',
    "    }",
    "",
    "    def preflight(self, utrace: urgap.UTrace) -> urgap.UTrace:",
    '        cmd = ["python", str(self.exe_path), "-m", "csv"]',
    "        for file in utrace.input_files:",
    '            cmd.extend(["-i", str(file.path)])  # .path downloads to scratch',
    '        cmd.extend(["-o", str(utrace.output_files[0].path)])',
    '        params = utrace.urun_dict.parameters[self.META_INFO["unode_full_identifier"]]',
    "        for key, value in params.items():",
    "            if value is not None:",
    "                cmd.extend([key, value])",
    "        utrace.urun_dict.command_list = cmd",
    "        return utrace",
    "",
    "    # execute() is inherited: runs command_list with subprocess",
    "    # postflight(utrace) is optional: move/rename outputs",
  ];

  const ANNOS = [
    { lines: [3, 4], title: "Subclass UNodeBase", text: "Drop the module into urgap/unodes (or a package that extends the urgap.unodes / urgap.wrappers namespace) and it is discovered automatically as FilterTabularToCSV:1.0.0, :2.0.0 and :latest." },
    { lines: [7, 8], title: "Name and wrapper version", text: "name must match the class name. The major wrapper version becomes part of every output name (…_w1_…): bump it whenever a wrapper change alters results." },
    { lines: [9, 10, 11, 12], title: "Versions of the wrapped resource", text: "exe_path points into urgap/resources, or to a system executable when prefixed with $ (e.g. \"$bowtie\"). Each version is its own node identity with its own port." },
    { lines: [13], title: "parameters_not_triggering_rerun", text: "Parameters that never change results, such as threads, cores or memory. They are excluded from the parameter digest, so tuning them never causes a rerun." },
    { lines: [14, 15, 16, 17, 18, 19], title: "uftype contracts", text: "Accepted inputs and produced outputs, each with min and max counts (-1 means unbounded). Inputs are filtered by uftype, and outputs are named from these declarations before the tool runs. An output with min 0 is optional." },
    { lines: [25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35], title: "preflight builds the command", text: "Translate the UTrace into command_list. Input paths trigger downloads to scratch, output paths are the scratch locations of the pre-named outputs, and parameters come from the URunDict under the node's full identifier." },
    { lines: [37, 38], title: "Inherited behaviour", text: "execute runs the command and checks the return code; naming, smart rerun, upload with lineage tags, UMeta and tracing all come from UNodeBase." },
  ];

  function highlight(line) {
    const parts = line.split(/("(?:[^"\\]|\\.)*"|#.*$)/);
    return parts.map((p) => {
      if (!p) return "";
      if (p.startsWith('"')) return `<span class="str">${esc(p)}</span>`;
      if (p.startsWith("#")) return `<span class="com">${esc(p)}</span>`;
      return esc(p)
        .replace(/\b(import|class|def|return|for|in|if|is|not|None|True|False)\b/g, '<span class="kw">$1</span>')
        .replace(/\b(preflight|execute|postflight)\b(?=\()/g, '<span class="fn">$1</span>');
    }).join("");
  }

  function initCode() {
    $("#code-view").innerHTML = CODE.map((l, i) => `<span class="ln" data-ln="${i}">${highlight(l) || " "}</span>`).join("");
    const annos = $("#code-annos");
    ANNOS.forEach((a, i) => {
      const d = document.createElement("div");
      d.className = "anno";
      d.tabIndex = 0;
      d.innerHTML = `<span class="n">${i + 1}</span><b>${esc(a.title)}</b><p>${esc(a.text)}</p>`;
      const on = () => {
        $$(".anno", annos).forEach((x) => x.classList.toggle("on", x === d));
        $$("#code-view .ln").forEach((ln) => ln.classList.toggle("hl", a.lines.includes(Number(ln.dataset.ln))));
      };
      d.addEventListener("mouseenter", on);
      d.addEventListener("focus", on);
      d.addEventListener("click", on);
      annos.appendChild(d);
    });
  }

  /* ------------------------------------------------------------ boot */

  function boot() {
    initToc();
    initArch();
    initAnatomy();
    initPac();
    initLifecycle();
    initDag();
    initTabs();
    initCode();
    renderPorts();
    renderBackends();
    loadInstallation();
  }

  // exposed for debugging and tests in the browser console
  window.urgapExplain = { md5, pyJson, paramDigest, inputDigest };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
