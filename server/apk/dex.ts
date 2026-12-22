/**
 * Pure TypeScript Dalvik Executable (classes.dex, format 035) assembler.
 * Generates a compact, fully spec-compliant Android WebView host activity:
 *
 *   public class com.packapk.shell.MainActivity extends android.app.Activity {
 *     private WebView webView;
 *     public MainActivity() { super(); }
 *     protected void onCreate(Bundle savedInstanceState) {
 *       super.onCreate(savedInstanceState);
 *       Window w = getWindow();
 *       w.clearFlags(0x04000000); // FLAG_TRANSLUCENT_STATUS
 *       w.addFlags(0x80000000);   // FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS
 *       w.setStatusBarColor(statusBarColorArgb);
 *       WebView v = new WebView(this);
 *       this.webView = v;
 *       v.setBackgroundColor(backgroundColorArgb);
 *       WebSettings s = v.getSettings();
 *       s.setJavaScriptEnabled(true);
 *       s.setDomStorageEnabled(true);
 *       s.setDatabaseEnabled(true);
 *       s.setAllowFileAccess(true);
 *       s.setAllowContentAccess(true);
 *       s.setAllowFileAccessFromFileURLs(true);
 *       s.setAllowUniversalAccessFromFileURLs(true);
 *       s.setLoadWithOverviewMode(true);
 *       s.setUseWideViewPort(true);
 *       s.setJavaScriptCanOpenWindowsAutomatically(true);
 *       s.setMediaPlaybackRequiresUserGesture(false);
 *       v.setWebViewClient(new WebViewClient());
 *       v.setWebChromeClient(new WebChromeClient());
 *       v.loadUrl(startUrl);
 *       setContentView(v);
 *     }
 *     public void onBackPressed() {
 *       if (webView != null && webView.canGoBack()) { webView.goBack(); return; }
 *       super.onBackPressed();
 *     }
 *     protected void onResume() { super.onResume(); if (webView != null) webView.onResume(); }
 *     protected void onPause()  { if (webView != null) webView.onPause();  super.onPause(); }
 *     protected void onDestroy(){ if (webView != null) webView.destroy();  super.onDestroy(); }
 *   }
 */

import crypto from 'node:crypto';

export interface DexOptions {
  classDescriptor?: string; // default: Lcom/packapk/shell/MainActivity;
  startUrl?: string; // default: file:///android_asset/www/index.html
  statusBarColorArgb?: number; // e.g. 0xff0f172a
  backgroundColorArgb?: number; // e.g. 0xffffffff
}

function writeUleb128(value: number): number[] {
  const bytes: number[] = [];
  let v = value >>> 0;
  do {
    let b = v & 0x7f;
    v >>>= 7;
    if (v !== 0) b |= 0x80;
    bytes.push(b);
  } while (v !== 0);
  return bytes;
}

function encodeMutf8(str: string): Buffer {
  // For ASCII / BMP strings used in descriptors and asset URLs, UTF-8 with length prefix matches MUTF-8
  const raw = Buffer.from(str, 'utf8');
  const len = Buffer.from(writeUleb128(str.length));
  return Buffer.concat([len, raw, Buffer.from([0])]);
}

function compareUtf16(a: string, b: string): number {
  const minLen = Math.min(a.length, b.length);
  for (let i = 0; i < minLen; i++) {
    const ca = a.charCodeAt(i);
    const cb = b.charCodeAt(i);
    if (ca !== cb) return ca - cb;
  }
  return a.length - b.length;
}

function adler32(buf: Buffer, start = 0): number {
  let s1 = 1;
  let s2 = 0;
  const MOD = 65521;
  for (let i = start; i < buf.length; i++) {
    s1 = (s1 + buf[i]) % MOD;
    s2 = (s2 + s1) % MOD;
  }
  return ((s2 << 16) | s1) >>> 0;
}

function align4(n: number): number {
  return (n + 3) & ~3;
}

interface ProtoDef {
  ret: string;
  params: string[];
  shorty: string;
}

interface FieldDef {
  cls: string;
  name: string;
  type: string;
}

interface MethodDef {
  cls: string;
  name: string;
  ret: string;
  params: string[];
}

function shortyType(desc: string): string {
  if (desc.startsWith('L') || desc.startsWith('[')) return 'L';
  return desc;
}

function protoKey(ret: string, params: string[]): string {
  return `${ret}|${params.join(',')}`;
}

function methodKey(m: MethodDef): string {
  return `${m.cls}->${m.name}(${m.params.join('')})${m.ret}`;
}

function fieldKey(f: FieldDef): string {
  return `${f.cls}->${f.name}:${f.type}`;
}

export function buildWebViewActivityDex(options: DexOptions = {}): Buffer {
  const MAIN_CLASS = options.classDescriptor ?? 'Lcom/packapk/shell/MainActivity;';
  const START_URL = options.startUrl ?? 'file:///android_asset/www/index.html';
  const STATUS_BAR_COLOR = (options.statusBarColorArgb ?? 0xff0f172a) >>> 0;
  const BG_COLOR = (options.backgroundColorArgb ?? 0xffffffff) >>> 0;

  const stringSet = new Set<string>();
  const addStr = (s: string) => {
    stringSet.add(s);
    return s;
  };

  const typeSet = new Set<string>();
  const addType = (t: string) => {
    typeSet.add(t);
    addStr(t);
    return t;
  };

  const protoMap = new Map<string, ProtoDef>();
  const addProto = (ret: string, params: string[]) => {
    addType(ret);
    params.forEach(addType);
    const shorty = shortyType(ret) + params.map(shortyType).join('');
    addStr(shorty);
    const k = protoKey(ret, params);
    if (!protoMap.has(k)) protoMap.set(k, { ret, params, shorty });
    return k;
  };

  const fieldDefs: FieldDef[] = [
    { cls: MAIN_CLASS, name: 'webView', type: 'Landroid/webkit/WebView;' },
  ];
  for (const f of fieldDefs) {
    addType(f.cls);
    addStr(f.name);
    addType(f.type);
  }

  const methodDefs: MethodDef[] = [
    // Object / Activity / MainActivity
    { cls: MAIN_CLASS, name: '<init>', ret: 'V', params: [] },
    { cls: MAIN_CLASS, name: 'onCreate', ret: 'V', params: ['Landroid/os/Bundle;'] },
    { cls: MAIN_CLASS, name: 'onBackPressed', ret: 'V', params: [] },
    { cls: MAIN_CLASS, name: 'onResume', ret: 'V', params: [] },
    { cls: MAIN_CLASS, name: 'onPause', ret: 'V', params: [] },
    { cls: MAIN_CLASS, name: 'onDestroy', ret: 'V', params: [] },
    { cls: MAIN_CLASS, name: 'getWindow', ret: 'Landroid/view/Window;', params: [] },
    { cls: MAIN_CLASS, name: 'setContentView', ret: 'V', params: ['Landroid/view/View;'] },

    { cls: 'Landroid/app/Activity;', name: '<init>', ret: 'V', params: [] },
    { cls: 'Landroid/app/Activity;', name: 'onCreate', ret: 'V', params: ['Landroid/os/Bundle;'] },
    { cls: 'Landroid/app/Activity;', name: 'onBackPressed', ret: 'V', params: [] },
    { cls: 'Landroid/app/Activity;', name: 'onResume', ret: 'V', params: [] },
    { cls: 'Landroid/app/Activity;', name: 'onPause', ret: 'V', params: [] },
    { cls: 'Landroid/app/Activity;', name: 'onDestroy', ret: 'V', params: [] },

    // Window
    { cls: 'Landroid/view/Window;', name: 'clearFlags', ret: 'V', params: ['I'] },
    { cls: 'Landroid/view/Window;', name: 'addFlags', ret: 'V', params: ['I'] },
    { cls: 'Landroid/view/Window;', name: 'setStatusBarColor', ret: 'V', params: ['I'] },

    // WebView
    { cls: 'Landroid/webkit/WebView;', name: '<init>', ret: 'V', params: ['Landroid/content/Context;'] },
    { cls: 'Landroid/webkit/WebView;', name: 'setBackgroundColor', ret: 'V', params: ['I'] },
    { cls: 'Landroid/webkit/WebView;', name: 'getSettings', ret: 'Landroid/webkit/WebSettings;', params: [] },
    { cls: 'Landroid/webkit/WebView;', name: 'setWebViewClient', ret: 'V', params: ['Landroid/webkit/WebViewClient;'] },
    { cls: 'Landroid/webkit/WebView;', name: 'setWebChromeClient', ret: 'V', params: ['Landroid/webkit/WebChromeClient;'] },
    { cls: 'Landroid/webkit/WebView;', name: 'loadUrl', ret: 'V', params: ['Ljava/lang/String;'] },
    { cls: 'Landroid/webkit/WebView;', name: 'canGoBack', ret: 'Z', params: [] },
    { cls: 'Landroid/webkit/WebView;', name: 'goBack', ret: 'V', params: [] },
    { cls: 'Landroid/webkit/WebView;', name: 'onResume', ret: 'V', params: [] },
    { cls: 'Landroid/webkit/WebView;', name: 'onPause', ret: 'V', params: [] },
    { cls: 'Landroid/webkit/WebView;', name: 'destroy', ret: 'V', params: [] },

    // WebViewClient / WebChromeClient
    { cls: 'Landroid/webkit/WebViewClient;', name: '<init>', ret: 'V', params: [] },
    { cls: 'Landroid/webkit/WebChromeClient;', name: '<init>', ret: 'V', params: [] },

    // WebSettings
    { cls: 'Landroid/webkit/WebSettings;', name: 'setJavaScriptEnabled', ret: 'V', params: ['Z'] },
    { cls: 'Landroid/webkit/WebSettings;', name: 'setDomStorageEnabled', ret: 'V', params: ['Z'] },
    { cls: 'Landroid/webkit/WebSettings;', name: 'setDatabaseEnabled', ret: 'V', params: ['Z'] },
    { cls: 'Landroid/webkit/WebSettings;', name: 'setAllowFileAccess', ret: 'V', params: ['Z'] },
    { cls: 'Landroid/webkit/WebSettings;', name: 'setAllowContentAccess', ret: 'V', params: ['Z'] },
    { cls: 'Landroid/webkit/WebSettings;', name: 'setAllowFileAccessFromFileURLs', ret: 'V', params: ['Z'] },
    { cls: 'Landroid/webkit/WebSettings;', name: 'setAllowUniversalAccessFromFileURLs', ret: 'V', params: ['Z'] },
    { cls: 'Landroid/webkit/WebSettings;', name: 'setLoadWithOverviewMode', ret: 'V', params: ['Z'] },
    { cls: 'Landroid/webkit/WebSettings;', name: 'setUseWideViewPort', ret: 'V', params: ['Z'] },
    { cls: 'Landroid/webkit/WebSettings;', name: 'setJavaScriptCanOpenWindowsAutomatically', ret: 'V', params: ['Z'] },
    { cls: 'Landroid/webkit/WebSettings;', name: 'setMediaPlaybackRequiresUserGesture', ret: 'V', params: ['Z'] },
    { cls: 'Landroid/webkit/WebSettings;', name: 'setMixedContentMode', ret: 'V', params: ['I'] },
  ];

  for (const m of methodDefs) {
    addType(m.cls);
    addStr(m.name);
    addProto(m.ret, m.params);
  }

  addStr(START_URL);
  addStr('MainActivity.java');

  // Sort string_ids by UTF-16 code units
  const strings = Array.from(stringSet).sort(compareUtf16);
  const sIdx = (s: string): number => {
    const i = strings.indexOf(s);
    if (i < 0) throw new Error(`Missing DEX string: ${s}`);
    return i;
  };

  // Sort type_ids by string_id index
  const types = Array.from(typeSet).sort((a, b) => sIdx(a) - sIdx(b));
  const tIdx = (t: string): number => {
    const i = types.indexOf(t);
    if (i < 0) throw new Error(`Missing DEX type: ${t}`);
    return i;
  };

  // Sort proto_ids by (return_type_idx, param type_idx lexicographically)
  const protos = Array.from(protoMap.values()).sort((a, b) => {
    const retCmp = tIdx(a.ret) - tIdx(b.ret);
    if (retCmp !== 0) return retCmp;
    const minP = Math.min(a.params.length, b.params.length);
    for (let i = 0; i < minP; i++) {
      const pCmp = tIdx(a.params[i]) - tIdx(b.params[i]);
      if (pCmp !== 0) return pCmp;
    }
    return a.params.length - b.params.length;
  });
  const pIdx = (ret: string, params: string[]): number => {
    const k = protoKey(ret, params);
    const i = protos.findIndex((p) => protoKey(p.ret, p.params) === k);
    if (i < 0) throw new Error(`Missing DEX proto: ${k}`);
    return i;
  };

  // Sort field_ids by (class_idx, name_idx, type_idx)
  const fields = [...fieldDefs].sort((a, b) => {
    return tIdx(a.cls) - tIdx(b.cls) || sIdx(a.name) - sIdx(b.name) || tIdx(a.type) - tIdx(b.type);
  });
  const fIdx = (cls: string, name: string, type: string): number => {
    const k = fieldKey({ cls, name, type });
    const i = fields.findIndex((f) => fieldKey(f) === k);
    if (i < 0) throw new Error(`Missing DEX field: ${k}`);
    return i;
  };

  // Sort method_ids by (class_idx, name_idx, proto_idx)
  const methods = [...methodDefs].sort((a, b) => {
    return (
      tIdx(a.cls) - tIdx(b.cls) ||
      sIdx(a.name) - sIdx(b.name) ||
      pIdx(a.ret, a.params) - pIdx(b.ret, b.params)
    );
  });
  const mIdx = (cls: string, name: string, ret: string, params: string[]): number => {
    const k = methodKey({ cls, name, ret, params });
    const i = methods.findIndex((m) => methodKey(m) === k);
    if (i < 0) throw new Error(`Missing DEX method: ${k}`);
    return i;
  };

  // Helper emitting 16-bit Dalvik code units
  class CodeBuilder {
    private units: number[] = [];
    get size(): number {
      return this.units.length;
    }
    emit(...words: number[]) {
      for (const w of words) this.units.push(w & 0xffff);
    }
    const4(v: number, imm: number) {
      this.emit(0x12 | (v << 8) | ((imm & 0xf) << 12));
    }
    const32(v: number, imm: number) {
      const u = imm >>> 0;
      this.emit(0x14 | (v << 8), u & 0xffff, (u >>> 16) & 0xffff);
    }
    constString(v: number, str: string) {
      this.emit(0x1a | (v << 8), sIdx(str));
    }
    newInstance(v: number, type: string) {
      this.emit(0x22 | (v << 8), tIdx(type));
    }
    moveResult(v: number) {
      this.emit(0x0a | (v << 8));
    }
    moveResultObject(v: number) {
      this.emit(0x0c | (v << 8));
    }
    igetObject(vDest: number, vObj: number, cls: string, name: string, type: string) {
      this.emit(0x54 | (((vObj << 4) | vDest) << 8), fIdx(cls, name, type));
    }
    iputObject(vSrc: number, vObj: number, cls: string, name: string, type: string) {
      this.emit(0x5b | (((vObj << 4) | vSrc) << 8), fIdx(cls, name, type));
    }
    invoke35c(opcode: number, methodIndex: number, regs: number[]) {
      const count = regs.length;
      const r0 = regs[0] ?? 0;
      const r1 = regs[1] ?? 0;
      const r2 = regs[2] ?? 0;
      const r3 = regs[3] ?? 0;
      const r4 = regs[4] ?? 0;
      this.emit(
        opcode | (((count << 4) | r4) << 8),
        methodIndex,
        (r0 & 0xf) | ((r1 & 0xf) << 4) | ((r2 & 0xf) << 8) | ((r3 & 0xf) << 12),
      );
    }
    invokeVirtual(cls: string, name: string, ret: string, params: string[], regs: number[]) {
      this.invoke35c(0x6e, mIdx(cls, name, ret, params), regs);
    }
    invokeSuper(cls: string, name: string, ret: string, params: string[], regs: number[]) {
      this.invoke35c(0x6f, mIdx(cls, name, ret, params), regs);
    }
    invokeDirect(cls: string, name: string, ret: string, params: string[], regs: number[]) {
      this.invoke35c(0x70, mIdx(cls, name, ret, params), regs);
    }
    ifEqzPlaceholder(v: number): number {
      const pos = this.units.length;
      this.emit(0x38 | (v << 8), 0);
      return pos;
    }
    patchBranch(pos: number) {
      const offset = this.units.length - pos;
      this.units[pos + 1] = offset & 0xffff;
    }
    returnVoid() {
      this.emit(0x0e);
    }
    toBuffer(registersSize: number, insSize: number, outsSize: number): Buffer {
      const codeBytes = this.units.length * 2;
      const buf = Buffer.alloc(16 + codeBytes);
      buf.writeUInt16LE(registersSize, 0);
      buf.writeUInt16LE(insSize, 2);
      buf.writeUInt16LE(outsSize, 4);
      buf.writeUInt16LE(0, 6); // tries_size
      buf.writeUInt32LE(0, 8); // debug_info_off
      buf.writeUInt32LE(this.units.length, 12); // insns_size in 16-bit code units
      for (let i = 0; i < this.units.length; i++) {
        buf.writeUInt16LE(this.units[i], 16 + i * 2);
      }
      return buf;
    }
  }

  // 1) <init>()V — registers=1 (v0=this), ins=1, outs=1
  const initCode = new CodeBuilder();
  initCode.invokeDirect('Landroid/app/Activity;', '<init>', 'V', [], [0]);
  initCode.returnVoid();
  const initBuf = initCode.toBuffer(1, 1, 1);

  // 2) onCreate(Bundle)V — registers=6 (v0..v3 locals, v4=this, v5=savedInstanceState), ins=2, outs=2
  const oc = new CodeBuilder();
  oc.invokeSuper('Landroid/app/Activity;', 'onCreate', 'V', ['Landroid/os/Bundle;'], [4, 5]);

  // Window w = getWindow();
  oc.invokeVirtual(MAIN_CLASS, 'getWindow', 'Landroid/view/Window;', [], [4]);
  oc.moveResultObject(0);
  oc.const32(1, 0x04000000); // FLAG_TRANSLUCENT_STATUS
  oc.invokeVirtual('Landroid/view/Window;', 'clearFlags', 'V', ['I'], [0, 1]);
  oc.const32(1, 0x80000000); // FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS
  oc.invokeVirtual('Landroid/view/Window;', 'addFlags', 'V', ['I'], [0, 1]);
  oc.const32(1, STATUS_BAR_COLOR);
  oc.invokeVirtual('Landroid/view/Window;', 'setStatusBarColor', 'V', ['I'], [0, 1]);

  // WebView v0 = new WebView(this);
  oc.newInstance(0, 'Landroid/webkit/WebView;');
  oc.invokeDirect('Landroid/webkit/WebView;', '<init>', 'V', ['Landroid/content/Context;'], [0, 4]);
  oc.iputObject(0, 4, MAIN_CLASS, 'webView', 'Landroid/webkit/WebView;');

  // v0.setBackgroundColor(BG_COLOR);
  oc.const32(1, BG_COLOR);
  oc.invokeVirtual('Landroid/webkit/WebView;', 'setBackgroundColor', 'V', ['I'], [0, 1]);

  // WebSettings v1 = v0.getSettings();
  oc.invokeVirtual('Landroid/webkit/WebView;', 'getSettings', 'Landroid/webkit/WebSettings;', [], [0]);
  oc.moveResultObject(1);
  oc.const4(2, 1); // true
  oc.const4(3, 0); // false

  for (const setter of [
    'setJavaScriptEnabled',
    'setDomStorageEnabled',
    'setDatabaseEnabled',
    'setAllowFileAccess',
    'setAllowContentAccess',
    'setAllowFileAccessFromFileURLs',
    'setAllowUniversalAccessFromFileURLs',
    'setLoadWithOverviewMode',
    'setUseWideViewPort',
    'setJavaScriptCanOpenWindowsAutomatically',
  ]) {
    oc.invokeVirtual('Landroid/webkit/WebSettings;', setter, 'V', ['Z'], [1, 2]);
  }
  oc.invokeVirtual('Landroid/webkit/WebSettings;', 'setMediaPlaybackRequiresUserGesture', 'V', ['Z'], [1, 3]);
  // MIXED_CONTENT_ALWAYS_ALLOW = 0
  oc.invokeVirtual('Landroid/webkit/WebSettings;', 'setMixedContentMode', 'V', ['I'], [1, 3]);

  // v0.setWebViewClient(new WebViewClient());
  oc.newInstance(2, 'Landroid/webkit/WebViewClient;');
  oc.invokeDirect('Landroid/webkit/WebViewClient;', '<init>', 'V', [], [2]);
  oc.invokeVirtual('Landroid/webkit/WebView;', 'setWebViewClient', 'V', ['Landroid/webkit/WebViewClient;'], [0, 2]);

  // v0.setWebChromeClient(new WebChromeClient());
  oc.newInstance(2, 'Landroid/webkit/WebChromeClient;');
  oc.invokeDirect('Landroid/webkit/WebChromeClient;', '<init>', 'V', [], [2]);
  oc.invokeVirtual('Landroid/webkit/WebView;', 'setWebChromeClient', 'V', ['Landroid/webkit/WebChromeClient;'], [0, 2]);

  // v0.loadUrl(START_URL);
  oc.constString(2, START_URL);
  oc.invokeVirtual('Landroid/webkit/WebView;', 'loadUrl', 'V', ['Ljava/lang/String;'], [0, 2]);

  // this.setContentView(v0);
  oc.invokeVirtual(MAIN_CLASS, 'setContentView', 'V', ['Landroid/view/View;'], [4, 0]);
  oc.returnVoid();
  const onCreateBuf = oc.toBuffer(6, 2, 2);

  // 3) onBackPressed()V — registers=3 (v0, v1 locals, v2=this), ins=1, outs=1
  const ob = new CodeBuilder();
  ob.igetObject(0, 2, MAIN_CLASS, 'webView', 'Landroid/webkit/WebView;');
  const b1 = ob.ifEqzPlaceholder(0);
  ob.invokeVirtual('Landroid/webkit/WebView;', 'canGoBack', 'Z', [], [0]);
  ob.moveResult(1);
  const b2 = ob.ifEqzPlaceholder(1);
  ob.invokeVirtual('Landroid/webkit/WebView;', 'goBack', 'V', [], [0]);
  ob.returnVoid();
  ob.patchBranch(b1);
  ob.patchBranch(b2);
  ob.invokeSuper('Landroid/app/Activity;', 'onBackPressed', 'V', [], [2]);
  ob.returnVoid();
  const onBackBuf = ob.toBuffer(3, 1, 1);

  // 4) onResume()V — registers=2 (v0 local, v1=this), ins=1, outs=1
  const or = new CodeBuilder();
  or.invokeSuper('Landroid/app/Activity;', 'onResume', 'V', [], [1]);
  or.igetObject(0, 1, MAIN_CLASS, 'webView', 'Landroid/webkit/WebView;');
  const rSkip = or.ifEqzPlaceholder(0);
  or.invokeVirtual('Landroid/webkit/WebView;', 'onResume', 'V', [], [0]);
  or.patchBranch(rSkip);
  or.returnVoid();
  const onResumeBuf = or.toBuffer(2, 1, 1);

  // 5) onPause()V — registers=2 (v0 local, v1=this), ins=1, outs=1
  const op = new CodeBuilder();
  op.igetObject(0, 1, MAIN_CLASS, 'webView', 'Landroid/webkit/WebView;');
  const pSkip = op.ifEqzPlaceholder(0);
  op.invokeVirtual('Landroid/webkit/WebView;', 'onPause', 'V', [], [0]);
  op.patchBranch(pSkip);
  op.invokeSuper('Landroid/app/Activity;', 'onPause', 'V', [], [1]);
  op.returnVoid();
  const onPauseBuf = op.toBuffer(2, 1, 1);

  // 6) onDestroy()V — registers=2 (v0 local, v1=this), ins=1, outs=1
  const od = new CodeBuilder();
  od.igetObject(0, 1, MAIN_CLASS, 'webView', 'Landroid/webkit/WebView;');
  const dSkip = od.ifEqzPlaceholder(0);
  od.invokeVirtual('Landroid/webkit/WebView;', 'destroy', 'V', [], [0]);
  od.patchBranch(dSkip);
  od.invokeSuper('Landroid/app/Activity;', 'onDestroy', 'V', [], [1]);
  od.returnVoid();
  const onDestroyBuf = od.toBuffer(2, 1, 1);

  // Compute exact section layout
  const HEADER_SIZE = 0x70;
  const stringIdsOff = HEADER_SIZE;
  const stringIdsSize = strings.length;
  const typeIdsOff = stringIdsOff + stringIdsSize * 4;
  const typeIdsSize = types.length;
  const protoIdsOff = typeIdsOff + typeIdsSize * 4;
  const protoIdsSize = protos.length;
  const fieldIdsOff = protoIdsOff + protoIdsSize * 12;
  const fieldIdsSize = fields.length;
  const methodIdsOff = fieldIdsOff + fieldIdsSize * 8;
  const methodIdsSize = methods.length;
  const classDefsOff = methodIdsOff + methodIdsSize * 8;
  const classDefsSize = 1;

  const dataOff = align4(classDefsOff + classDefsSize * 32);

  // Lay out data section items in order
  let cursor = dataOff;

  // type_lists for protos with parameters
  const paramTypeListOffsets = new Map<string, number>();
  const typeListBuffers: Array<{ off: number; buf: Buffer }> = [];
  for (const p of protos) {
    if (p.params.length === 0) continue;
    cursor = align4(cursor);
    const tlBuf = Buffer.alloc(4 + p.params.length * 2);
    tlBuf.writeUInt32LE(p.params.length, 0);
    for (let i = 0; i < p.params.length; i++) {
      tlBuf.writeUInt16LE(tIdx(p.params[i]), 4 + i * 2);
    }
    paramTypeListOffsets.set(protoKey(p.ret, p.params), cursor);
    typeListBuffers.push({ off: cursor, buf: tlBuf });
    cursor += tlBuf.length;
  }
  const typeListCount = typeListBuffers.length;
  const typeListStartOff = typeListCount > 0 ? typeListBuffers[0].off : 0;

  // string_data_items
  const stringDataStartOff = cursor;
  const stringDataOffsets: number[] = [];
  const stringDataBuffers: Buffer[] = [];
  for (const s of strings) {
    const sb = encodeMutf8(s);
    stringDataOffsets.push(cursor);
    stringDataBuffers.push(sb);
    cursor += sb.length;
  }

  // code_items (each 4-byte aligned)
  const codeItems = [
    { name: '<init>', ret: 'V', params: [], access: 0x10001, buf: initBuf }, // ACC_PUBLIC | ACC_CONSTRUCTOR
    { name: 'onCreate', ret: 'V', params: ['Landroid/os/Bundle;'], access: 0x0004, buf: onCreateBuf }, // ACC_PROTECTED
    { name: 'onBackPressed', ret: 'V', params: [], access: 0x0001, buf: onBackBuf }, // ACC_PUBLIC
    { name: 'onResume', ret: 'V', params: [], access: 0x0004, buf: onResumeBuf }, // ACC_PROTECTED
    { name: 'onPause', ret: 'V', params: [], access: 0x0004, buf: onPauseBuf }, // ACC_PROTECTED
    { name: 'onDestroy', ret: 'V', params: [], access: 0x0004, buf: onDestroyBuf }, // ACC_PROTECTED
  ];

  cursor = align4(cursor);
  const codeItemsStartOff = cursor;
  const codeOffsets: number[] = [];
  for (const ci of codeItems) {
    cursor = align4(cursor);
    codeOffsets.push(cursor);
    cursor += ci.buf.length;
  }

  // class_data_item (no static fields, 1 instance field, 1 direct method, 5 virtual methods)
  const classDataOff = cursor;
  const directMethods = codeItems
    .map((ci, i) => ({ ci, idx: mIdx(MAIN_CLASS, ci.name, ci.ret, ci.params), codeOff: codeOffsets[i] }))
    .filter((m) => m.ci.name === '<init>')
    .sort((a, b) => a.idx - b.idx);
  const virtualMethods = codeItems
    .map((ci, i) => ({ ci, idx: mIdx(MAIN_CLASS, ci.name, ci.ret, ci.params), codeOff: codeOffsets[i] }))
    .filter((m) => m.ci.name !== '<init>')
    .sort((a, b) => a.idx - b.idx);

  const classDataBytes: number[] = [
    ...writeUleb128(0), // static_fields_size
    ...writeUleb128(1), // instance_fields_size
    ...writeUleb128(directMethods.length),
    ...writeUleb128(virtualMethods.length),
    // instance field: webView (ACC_PRIVATE = 0x0002)
    ...writeUleb128(fIdx(MAIN_CLASS, 'webView', 'Landroid/webkit/WebView;')),
    ...writeUleb128(0x0002),
  ];

  let prevMethodIdx = 0;
  for (const m of directMethods) {
    classDataBytes.push(...writeUleb128(m.idx - prevMethodIdx));
    classDataBytes.push(...writeUleb128(m.ci.access));
    classDataBytes.push(...writeUleb128(m.codeOff));
    prevMethodIdx = m.idx;
  }
  prevMethodIdx = 0;
  for (const m of virtualMethods) {
    classDataBytes.push(...writeUleb128(m.idx - prevMethodIdx));
    classDataBytes.push(...writeUleb128(m.ci.access));
    classDataBytes.push(...writeUleb128(m.codeOff));
    prevMethodIdx = m.idx;
  }
  const classDataBuf = Buffer.from(classDataBytes);
  cursor += classDataBuf.length;

  // map_list (4-byte aligned)
  cursor = align4(cursor);
  const mapOff = cursor;
  const mapEntries: Array<{ type: number; size: number; off: number }> = [
    { type: 0x0000, size: 1, off: 0 }, // HEADER_ITEM
    { type: 0x0001, size: stringIdsSize, off: stringIdsOff }, // STRING_ID_ITEM
    { type: 0x0002, size: typeIdsSize, off: typeIdsOff }, // TYPE_ID_ITEM
    { type: 0x0003, size: protoIdsSize, off: protoIdsOff }, // PROTO_ID_ITEM
    { type: 0x0004, size: fieldIdsSize, off: fieldIdsOff }, // FIELD_ID_ITEM
    { type: 0x0005, size: methodIdsSize, off: methodIdsOff }, // METHOD_ID_ITEM
    { type: 0x0006, size: classDefsSize, off: classDefsOff }, // CLASS_DEF_ITEM
  ];
  if (typeListCount > 0) {
    mapEntries.push({ type: 0x1001, size: typeListCount, off: typeListStartOff }); // TYPE_LIST
  }
  mapEntries.push(
    { type: 0x2002, size: strings.length, off: stringDataStartOff }, // STRING_DATA_ITEM
    { type: 0x2001, size: codeItems.length, off: codeItemsStartOff }, // CODE_ITEM
    { type: 0x2000, size: 1, off: classDataOff }, // CLASS_DATA_ITEM
    { type: 0x1000, size: 1, off: mapOff }, // MAP_LIST
  );

  const mapBuf = Buffer.alloc(4 + mapEntries.length * 12);
  mapBuf.writeUInt32LE(mapEntries.length, 0);
  mapEntries.forEach((e, idx) => {
    const base = 4 + idx * 12;
    mapBuf.writeUInt16LE(e.type, base);
    mapBuf.writeUInt16LE(0, base + 2);
    mapBuf.writeUInt32LE(e.size, base + 4);
    mapBuf.writeUInt32LE(e.off, base + 8);
  });

  const fileSize = mapOff + mapBuf.length;
  const dex = Buffer.alloc(fileSize);

  // Header
  Buffer.from('dex\n035\0', 'ascii').copy(dex, 0);
  dex.writeUInt32LE(fileSize, 0x20);
  dex.writeUInt32LE(HEADER_SIZE, 0x24);
  dex.writeUInt32LE(0x12345678, 0x28); // ENDIAN_CONSTANT
  dex.writeUInt32LE(0, 0x2c); // link_size
  dex.writeUInt32LE(0, 0x30); // link_off
  dex.writeUInt32LE(mapOff, 0x34);
  dex.writeUInt32LE(stringIdsSize, 0x38);
  dex.writeUInt32LE(stringIdsOff, 0x3c);
  dex.writeUInt32LE(typeIdsSize, 0x40);
  dex.writeUInt32LE(typeIdsOff, 0x44);
  dex.writeUInt32LE(protoIdsSize, 0x48);
  dex.writeUInt32LE(protoIdsOff, 0x4c);
  dex.writeUInt32LE(fieldIdsSize, 0x50);
  dex.writeUInt32LE(fieldIdsOff, 0x54);
  dex.writeUInt32LE(methodIdsSize, 0x58);
  dex.writeUInt32LE(methodIdsOff, 0x5c);
  dex.writeUInt32LE(classDefsSize, 0x60);
  dex.writeUInt32LE(classDefsOff, 0x64);
  dex.writeUInt32LE(fileSize - dataOff, 0x68); // data_size
  dex.writeUInt32LE(dataOff, 0x6c); // data_off

  // string_ids
  stringDataOffsets.forEach((off, i) => {
    dex.writeUInt32LE(off, stringIdsOff + i * 4);
  });
  // type_ids
  types.forEach((t, i) => {
    dex.writeUInt32LE(sIdx(t), typeIdsOff + i * 4);
  });
  // proto_ids
  protos.forEach((p, i) => {
    const base = protoIdsOff + i * 12;
    dex.writeUInt32LE(sIdx(p.shorty), base);
    dex.writeUInt32LE(tIdx(p.ret), base + 4);
    dex.writeUInt32LE(paramTypeListOffsets.get(protoKey(p.ret, p.params)) ?? 0, base + 8);
  });
  // field_ids
  fields.forEach((f, i) => {
    const base = fieldIdsOff + i * 8;
    dex.writeUInt16LE(tIdx(f.cls), base);
    dex.writeUInt16LE(tIdx(f.type), base + 2);
    dex.writeUInt32LE(sIdx(f.name), base + 4);
  });
  // method_ids
  methods.forEach((m, i) => {
    const base = methodIdsOff + i * 8;
    dex.writeUInt16LE(tIdx(m.cls), base);
    dex.writeUInt16LE(pIdx(m.ret, m.params), base + 2);
    dex.writeUInt32LE(sIdx(m.name), base + 4);
  });
  // class_defs
  dex.writeUInt32LE(tIdx(MAIN_CLASS), classDefsOff); // class_idx
  dex.writeUInt32LE(0x0001, classDefsOff + 4); // ACC_PUBLIC
  dex.writeUInt32LE(tIdx('Landroid/app/Activity;'), classDefsOff + 8); // superclass_idx
  dex.writeUInt32LE(0, classDefsOff + 12); // interfaces_off
  dex.writeUInt32LE(sIdx('MainActivity.java'), classDefsOff + 16); // source_file_idx
  dex.writeUInt32LE(0, classDefsOff + 20); // annotations_off
  dex.writeUInt32LE(classDataOff, classDefsOff + 24); // class_data_off
  dex.writeUInt32LE(0, classDefsOff + 28); // static_values_off

  // Copy data section items
  for (const tl of typeListBuffers) {
    tl.buf.copy(dex, tl.off);
  }
  stringDataBuffers.forEach((sb, i) => {
    sb.copy(dex, stringDataOffsets[i]);
  });
  codeItems.forEach((ci, i) => {
    ci.buf.copy(dex, codeOffsets[i]);
  });
  classDataBuf.copy(dex, classDataOff);
  mapBuf.copy(dex, mapOff);

  // SHA-1 signature over bytes [32..fileSize)
  const sha1 = crypto.createHash('sha1').update(dex.subarray(32)).digest();
  sha1.copy(dex, 12);

  // Adler-32 checksum over bytes [12..fileSize)
  const checksum = adler32(dex, 12);
  dex.writeUInt32LE(checksum, 8);

  return dex;
}
