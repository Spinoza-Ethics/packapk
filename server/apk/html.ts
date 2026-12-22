/**
 * HTML helpers: runtime shim, mobile meta tags, local reference rewriting for file:// WebViews.
 */

import { parseAttrs } from './project.js';

// Injected at the top of <head> for ALL bundled apps:
// 1) In-memory Storage fallback ONLY when native localStorage/sessionStorage throws (sandboxed preview iframes).
// 2) `process`/`global` shims so libraries written for Node/webpack don't crash with ReferenceError.
// 3) Vite preload errors are swallowed (chunks are inlined; modulepreload can't work under file://).
// 4) A readable error screen instead of a blank page when the app crashes on start.
export const RUNTIME_SHIM_SCRIPT = `<script data-packapk="shim">(function(){var w=window;function makeMem(){var s={};return{get length(){return Object.keys(s).length;},key:function(i){var k=Object.keys(s);return i<k.length?k[i]:null;},getItem:function(k){return Object.prototype.hasOwnProperty.call(s,k)?s[k]:null;},setItem:function(k,v){s[String(k)]=String(v);},removeItem:function(k){delete s[String(k)];},clear:function(){s={};}};}['localStorage','sessionStorage'].forEach(function(n){try{var t=w[n];var x='__pk_t__';t.setItem(x,'1');t.removeItem(x);}catch(e){try{Object.defineProperty(w,n,{configurable:true,value:makeMem()});}catch(_){}}});try{if(typeof w.global==='undefined')w.global=w;if(typeof w.process==='undefined')w.process={env:{NODE_ENV:'production'},browser:true,version:'',versions:{},platform:'browser',argv:[],cwd:function(){return '/';},nextTick:function(f){var a=[].slice.call(arguments,1);setTimeout(function(){f.apply(null,a);},0);}};else if(!w.process.env)w.process.env={NODE_ENV:'production'};}catch(_){}w.addEventListener('vite:preloadError',function(e){try{e.preventDefault();}catch(_){}});var shown=false;function appRendered(){var ids=['root','app','__next','main'];for(var i=0;i<ids.length;i++){var r=document.getElementById(ids[i]);if(r&&r.childElementCount>0)return true;}var b=document.body;if(!b)return false;for(var j=0;j<b.children.length;j++){var c=b.children[j];var tag=c.tagName;if(tag!=='SCRIPT'&&tag!=='STYLE'&&tag!=='NOSCRIPT'&&c.id!=='__pk_err__'&&c.id!=='__pk_build_badge__'&&c.id!=='root'&&c.id!=='app'&&(c.childElementCount>0||(c.textContent||'').trim()))return true;}return false;}function showErr(msg){try{if(appRendered())return;var el=document.getElementById('__pk_err__');if(!el){el=document.createElement('div');el.id='__pk_err__';el.style.cssText='position:fixed;inset:0;padding:20px;background:#0f172a;color:#f8fafc;font:13px/1.5 ui-monospace,monospace;overflow:auto;z-index:2147483647;white-space:pre-wrap;word-break:break-word;';(document.body||document.documentElement).appendChild(el);}if(!shown){el.textContent='This app hit an error while starting:\\n\\n';shown=true;}el.textContent+=msg+'\\n\\n';}catch(_){}}w.addEventListener('error',function(e){if(e&&e.message){showErr(e.message+(e.filename?'\\n'+e.filename+':'+e.lineno:''));}});w.addEventListener('unhandledrejection',function(e){var r=e&&e.reason;if(r){showErr((r&&r.stack)||r.message||String(r));}});})();</script>`;

export function escapeHtmlAttr(str: string): string {
  return str.replace(/[<>&"]/g, (ch) =>
    ch === '<' ? '&lt;' : ch === '>' ? '&gt;' : ch === '&' ? '&amp;' : '&quot;',
  );
}

export function injectIntoHead(html: string, snippet: string, where: 'start' | 'end' = 'start'): string {
  if (where === 'end' && /<\/head>/i.test(html)) {
    return html.replace(/<\/head>/i, `${snippet}\n</head>`);
  }
  if (/<head\b[^>]*>/i.test(html)) {
    return html.replace(/<head\b([^>]*)>/i, `<head$1>\n  ${snippet}`);
  }
  if (/<html\b[^>]*>/i.test(html)) {
    return html.replace(/<html\b([^>]*)>/i, `<html$1><head>\n  ${snippet}\n</head>`);
  }
  return `<!doctype html><html><head>\n  ${snippet}\n</head><body>${html}</body></html>`;
}

export function injectBeforeBodyEnd(html: string, snippet: string): string {
  const lower = html.toLowerCase();
  const idx = lower.lastIndexOf('</body>');
  if (idx !== -1) return html.slice(0, idx) + snippet + '\n' + html.slice(idx);
  const hidx = lower.lastIndexOf('</html>');
  if (hidx !== -1) return html.slice(0, hidx) + snippet + '\n' + html.slice(hidx);
  return html + snippet;
}

/** Make a JS/CSS payload safe to embed inside <script>/<style>. */
export function escapeInlineScript(js: string): string {
  return js.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--');
}
export function escapeInlineStyle(css: string): string {
  return css.replace(/<\/style/gi, '<\\/style');
}

/**
 * Rewrite root-relative or base-prefixed local URLs ("/assets/x.js", "/my-repo/assets/x.js")
 * to "./assets/x.js" so they work from file:///android_asset/www/.
 */
export function makeLocalRefResolver(existing: Set<string>) {
  return (ref: string): string | null => {
    if (!ref || /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(ref)) return null;
    const [clean, ...rest] = ref.split(/(?=[?#])/);
    const suffix = rest.join('');
    if (!clean.startsWith('/')) return null;
    let p = clean.replace(/^\/+/, '');
    try {
      p = decodeURI(p);
    } catch {
      // keep
    }
    if (!p) return `./index.html${suffix}`;
    if (existing.has(p)) return `./${encodeURI(p)}${suffix}`;
    // Strip a deploy base like /my-repo/ when the file exists without it
    const segs = p.split('/');
    for (let i = 1; i < segs.length; i++) {
      const cand = segs.slice(i).join('/');
      if (existing.has(cand)) return `./${encodeURI(cand)}${suffix}`;
    }
    return `./${encodeURI(p)}${suffix}`;
  };
}

export function rewriteHtmlLocalRefs(html: string, existing: Set<string>): string {
  const resolve = makeLocalRefResolver(existing);
  let out = html.replace(
    /(\s(?:src|href|poster|data|action|content)\s*=\s*)(["'])(\/[^"']*)\2/gi,
    (m, pre: string, q: string, url: string) => {
      // content= only for og/twitter/msapplication images
      if (/content\s*=\s*$/i.test(pre)) return m;
      const r = resolve(url);
      return r ? `${pre}${q}${r}${q}` : m;
    },
  );
  out = out.replace(/(\ssrcset\s*=\s*)(["'])([^"']*)\2/gi, (_m, pre: string, q: string, val: string) => {
    const rewritten = val
      .split(',')
      .map((part) => {
        const [url, ...desc] = part.trim().split(/\s+/);
        const r = resolve(url);
        return [r ?? url, ...desc].join(' ');
      })
      .join(', ');
    return `${pre}${q}${rewritten}${q}`;
  });
  return out;
}

/** CSS url(/x.png) -> url(./x.png) */
export function rewriteCssLocalRefs(css: string, existing: Set<string>): string {
  const resolve = makeLocalRefResolver(existing);
  return css.replace(/url\(\s*(["']?)(\/[^"')]+)\1\s*\)/g, (m, q: string, url: string) => {
    const r = resolve(url);
    return r ? `url(${q}${r}${q})` : m;
  });
}

/** `crossorigin` on file:// resources makes the WebView treat them as CORS requests, which fail. */
export function stripCrossorigin(html: string): string {
  return html.replace(/(<(?:script|link)\b[^>]*?)\s+crossorigin(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?/gi, '$1');
}

export function ensureMobileMeta(html: string, appName: string, themeColor: string): string {
  let out = html;
  if (!/<!doctype/i.test(out)) out = `<!doctype html>\n${out}`;
  if (!/<meta[^>]+name=["']viewport["']/i.test(out)) {
    out = injectIntoHead(
      out,
      `<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />`,
    );
  }
  if (!/<meta[^>]+name=["']theme-color["']/i.test(out)) {
    out = injectIntoHead(out, `<meta name="theme-color" content="${themeColor}" />`);
  }
  const safeTitle = escapeHtmlAttr(appName);
  if (/<title[^>]*>[\s\S]*?<\/title>/i.test(out)) {
    out = out.replace(/<title[^>]*>[\s\S]*?<\/title>/i, `<title>${safeTitle}</title>`);
  } else {
    out = injectIntoHead(out, `<title>${safeTitle}</title>`);
  }
  if (!out.includes('data-packapk="shim"')) out = injectIntoHead(out, RUNTIME_SHIM_SCRIPT);
  if (!/<meta[^>]+charset/i.test(out)) out = injectIntoHead(out, '<meta charset="UTF-8" />');
  return out;
}

/** Replace %PUBLIC_URL%, %BASE_URL%, %VITE_*% and %REACT_APP_*% placeholders. */
export function replaceHtmlEnv(html: string, env: Record<string, string>): string {
  return html
    .replace(/%PUBLIC_URL%\/?/g, './')
    .replace(/%BASE_URL%\/?/g, './')
    .replace(/%(VITE_[A-Z0-9_]+|REACT_APP_[A-Z0-9_]+|MODE|PROD|DEV)%/g, (m, key: string) => {
      if (key === 'MODE') return 'production';
      if (key === 'PROD') return 'true';
      if (key === 'DEV') return 'false';
      return key in env ? escapeHtmlAttr(env[key]) : m;
    });
}

export interface StrippedHtml {
  html: string;
  /** Local stylesheet hrefs (project-relative) that must be bundled. */
  stylesheets: string[];
  /** Inline module script bodies, in order. */
  inlineModules: string[];
  /** Tailwind CDN config script body, if any. */
  tailwindCdnConfig: string;
  hadTailwindCdn: boolean;
}

/**
 * Remove what the bundler replaces (module entry scripts, import maps, modulepreload,
 * local stylesheets, Tailwind CDN when compiled locally), keep everything else.
 */
export function stripForBundling(
  html: string,
  opts: {
    isModuleEntry: (src: string) => boolean;
    resolveLocal: (href: string) => string | null;
    dropTailwindCdn: boolean;
  },
): StrippedHtml {
  const stylesheets: string[] = [];
  const inlineModules: string[] = [];
  let tailwindCdnConfig = '';
  let hadTailwindCdn = false;

  let out = html.replace(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi, (full, attrText: string, body: string) => {
    const attrs = parseAttrs(attrText);
    const type = (attrs.type || '').toLowerCase();
    const src = attrs.src;
    if (type === 'importmap') return '';
    if (src && /cdn\.tailwindcss\.com|@tailwindcss\/browser/i.test(src)) {
      hadTailwindCdn = true;
      return opts.dropTailwindCdn ? '' : full;
    }
    if (!src && /\btailwind\.config\s*=/.test(body)) {
      tailwindCdnConfig = body;
      return opts.dropTailwindCdn ? '' : full;
    }
    if (src && opts.isModuleEntry(src)) return '';
    if (!src && type === 'module') {
      if (body.trim()) inlineModules.push(body);
      return '';
    }
    if (src && type === 'module' && /^(https?:)?\/\//i.test(src)) {
      // Remote ES module (e.g. esm.sh) – it is bundled from npm instead when it was in the import map
      return full;
    }
    return full;
  });

  out = out.replace(/<link\b[^>]*>/gi, (tag) => {
    const attrs = parseAttrs(tag.slice(5, -1));
    const rel = (attrs.rel || '').toLowerCase();
    if (rel === 'modulepreload' || (rel === 'preload' && attrs.as === 'script')) return '';
    if (rel.split(/\s+/).includes('stylesheet') && attrs.href && !/^(https?:)?\/\//i.test(attrs.href)) {
      const local = opts.resolveLocal(attrs.href);
      if (local && /\.(css|scss|sass|less)$/i.test(local)) {
        stylesheets.push(local);
        return '';
      }
    }
    return tag;
  });

  return { html: out, stylesheets, inlineModules, tailwindCdnConfig, hadTailwindCdn };
}

export const DEFAULT_SHELL = `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
  <title>App</title>
</head>
<body>
  <div id="root"></div>
</body>
</html>`;

export const BASE_STYLE = `<style data-packapk="base">*,*::before,*::after{box-sizing:border-box}html,body,#root{margin:0;padding:0;width:100%;height:100%;min-height:100%}html,body{font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;-webkit-tap-highlight-color:transparent}</style>`;
