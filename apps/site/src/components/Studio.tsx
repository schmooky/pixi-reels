/** @jsxImportSource react */
import { useEffect, useRef, useState } from 'react';
import Editor from '@monaco-editor/react';
import {
  Play,
  RotateCcw,
  AlertCircle,
  CheckCircle2,
  Code2,
  Boxes,
  Share2,
  Eye,
  Gauge,
  MessageSquare,
  Bug,
  X,
  ZoomIn,
  ZoomOut,
  Maximize2,
} from 'lucide-react';
import { SymbolsTab } from './studio/SymbolsTab.tsx';
import { ShareDialog } from './studio/ShareDialog.tsx';
import { CanvasSkeleton } from './CanvasSkeleton.tsx';
import { useMinDisplay } from './useMinDisplay.ts';
import { cn } from '@/lib/utils';
import { Kbd, KbdChord } from '@/components/ui/kbd';
import { Application, type Texture } from 'pixi.js';
import { gsap } from 'gsap';
import {
  ReelSetBuilder,
  enableDebug,
  type ReelSet,
  type SymbolData,
  type SymbolRegistry,
} from 'pixi-reels';
import { createAssets, setReadouts, CUE_STRIP, type RecipeAssets, type RecipeResult } from '@pixi-reels/kit';
import { runRecipeModule, OFF_STAGE } from '@/lib/recipeModule';
import { attachCamera, type StudioCamera } from '@/lib/studio/camera';
import { attachRecipeDebug, DEFAULT_GROUPS, LAYER_GROUPS, type LayerGroup, type RecipeDebugHandle } from '@/lib/recipeDebug';
import { EventsPanel } from './EventsPanel';
import {
  loadConfig,
  saveConfig,
} from '@/lib/studio/db.js';
import {
  applyStudioConfig,
  revokeBlobUrls,
  type StudioInjectables,
  type UserSymbolBinding,
} from '@/lib/studio/applyConfig.js';
import type { StudioConfig } from '@/lib/studio/types.js';


const DEFAULT_CODE = `// pixi-reels studio
// Edit this module and press Run (Cmd/Ctrl+Enter). Every recipe on the site
// opens here too: a recipe is a module, and what you read is what runs.
//
// Import what you need. The runtime resolves:
//   pixi-reels, pixi-reels/spine, pixi-reels/debug, pixi.js, gsap, pixi-silk,
//   @esotericsoftware/spine-pixi-v8, @pixi-reels/kit, @pixi-reels/kit/spine,
//   @pixi-reels/kit/sound, @pixi-reels/kit/ways
//
// The host hands the recipe a RecipeContext:
//   app             PixiJS Application (.ticker, .screen, .stage)
//   userSymbols     Studio only: Record<id, { Class, options }> from the Symbols tab
//   userSymbolData  Studio only: Record<id, { unmask?: boolean }>, applied by the builder
//
// The recipe adds its set to app.stage, wires its control (tapToSpin: a tap
// starts a round, a tap mid-round skips it) and its sounds, and returns
// { reelSet } so the host can draw the debug overlay on it. Copy the module
// into a game as it is: npm i pixi-reels @pixi-reels/kit.
import { prewarmSpinTextures, ReelSetBuilder, SpeedPresets, SpinTextureCache, StaticSpinSymbol } from 'pixi-reels';
import { createAssets, GENERIC_SYMBOL_IDS, GENERIC_WEIGHTS, pickWeighted, StickerSymbol, tapToSpin } from '@pixi-reels/kit';
import { reelSounds } from '@pixi-reels/kit/sound';
import type { RecipeContext, RecipeResult } from '@pixi-reels/kit';

export default async function recipe({ app }: RecipeContext): Promise<RecipeResult> {
  // Eleven flat stickers, one texture each; the rig does the motion.
  const { textures } = await createAssets().genericSymbols();
  const weights = GENERIC_WEIGHTS;
  // One spin-texture cache per set: the reels spin a baked motion blur of
  // each sticker, no filter per frame, baked up front so the first spin
  // never pays the capture.
  const cache = new SpinTextureCache({ renderer: app.renderer });
  prewarmSpinTextures({ cache, ids: [...GENERIC_SYMBOL_IDS], createSymbol: () => new StickerSymbol({ textures }), width: 90, height: 90 });

  const reelSet = new ReelSetBuilder()
    .reels(5)
    .visibleCells(3)
    .symbolSize(90, 90)
    .symbolGap(4, 4)
    .symbols((r) => {
      for (const id of GENERIC_SYMBOL_IDS) {
        r.register(id, StaticSpinSymbol, { createInner: () => new StickerSymbol({ textures }), cache, blurRampMs: 140 });
      }
    })
    .weights(weights)
    .speed('normal', SpeedPresets.NORMAL)
    .speed('turbo', SpeedPresets.TURBO)
    .ticker(app.ticker)
    .build();

  app.stage.addChild(reelSet);
  reelSounds(reelSet);
  tapToSpin(app, {
    reelSet,
    next: () =>
      Array.from({ length: 5 }, () =>
        Array.from({ length: 3 }, () => pickWeighted(weights)),
      ),
  });
  return { reelSet };
}
`;

interface StudioEnv {
  app: Application;
}

/**
 * Read `#code=<base64>` from `location.hash` once on mount. Returns the
 * decoded source (or null), and clears the hash from the URL so a refresh
 * doesn't re-trigger the recipe-open prompt. Mirrors the encoder in
 * RecipeRunner's `openInStudio()`.
 */
function consumeHashCode(): { code: string; debug: boolean } | null {
  if (typeof location === 'undefined') return null;
  // The code is raw base64 (its `+` and `=` would not survive
  // URLSearchParams), so split it off by hand; only the flags after it are
  // a query string.
  const m = location.hash.match(/^#code=([^&]*)(?:&(.*))?$/);
  if (!m) return null;
  const params = new URLSearchParams(m[2] ?? '');
  let decoded: string;
  try {
    decoded = decodeURIComponent(escape(atob(m[1])));
  } catch {
    return null;
  }
  try {
    history.replaceState(null, '', location.pathname + location.search);
  } catch { /* ignore */ }
  // `&debug=1`: the docs page's Debug button, which wants the overlay and
  // the events panel open as soon as the recipe mounts.
  return { code: decoded, debug: params.get('debug') === '1' };
}

type BuildResult = RecipeResult;

/**
 * Subclass of ReelSetBuilder the studio resolves `import { ReelSetBuilder }
 * from 'pixi-reels'` to in place of the engine's. Auto-applies the per-symbol overrides from the
 * Symbols tab (currently: `unmask`) in `.build()`, so the user doesn't
 * have to remember `.symbolData(userSymbolData)` themselves. The
 * Symbols-tab UI is the source of truth for these flags. if the user
 * also calls `.symbolData(...)` manually with the same id, the merge
 * order in ReelSetBuilder.symbolData (line 309: spread merge) means
 * our studio data wins. That matches user intent: toggling the row
 * should always reflect on the running reels. Only ids the code
 * registered get them: the builder throws on `symbolData` for any other
 * id, and an uploaded symbol the code never registers has no reel to show on.
 *
 * Bundling the overrides into a factory-built subclass keeps user code
 * looking exactly like sandbox/recipe code (`new ReelSetBuilder()` with
 * no args). no studio-specific API to learn.
 */
function makeStudioReelSetBuilder(
  studioOverrides: Record<string, Partial<SymbolData>>,
): typeof ReelSetBuilder {
  if (Object.keys(studioOverrides).length === 0) return ReelSetBuilder;
  return class StudioReelSetBuilder extends ReelSetBuilder {
    private _studioRegistry: SymbolRegistry | null = null;
    override symbols(configurator: (registry: SymbolRegistry) => void): this {
      return super.symbols((registry) => {
        this._studioRegistry = registry;
        configurator(registry);
      });
    }
    override build(): ReelSet {
      const registry = this._studioRegistry;
      const registered = Object.entries(studioOverrides).filter(([id]) => registry?.has(id));
      if (registered.length > 0) this.symbolData(Object.fromEntries(registered));
      return super.build();
    }
  } as typeof ReelSetBuilder;
}

/**
 * The site's asset kits, with the Symbols-tab uploads folded into the
 * prototype atlas so `assets.prototypeAtlas()` in a recipe sees them.
 */
function studioAssets(uploads: Record<string, Texture>): RecipeAssets {
  const base = createAssets();
  if (Object.keys(uploads).length === 0) return base;
  return {
    ...base,
    prototypeAtlas: async () => {
      const set = await base.prototypeAtlas();
      return { ...set, textures: { ...set.textures, ...uploads } };
    },
  };
}

type TabId = 'code' | 'symbols';

export default function Studio() {
  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const envRef = useRef<StudioEnv | null>(null);
  const reelSetRef = useRef<ReelSet | null>(null);
  // True between a successful run and the next teardown.
  const mountedRef = useRef(false);
  const cleanupRef = useRef<(() => void) | null>(null);
  const lastInjectablesRef = useRef<StudioInjectables | null>(null);
  // Set by `run()` to a closure that recentres + scales the current reelSet
  // inside the (possibly-resized) canvas pane. Called from the ResizeObserver
  // so layout changes (the debug pane opening, a window resize) all
  // refit through a single path.
  const fitRef = useRef<(() => void) | null>(null);
  const cameraRef = useRef<StudioCamera | null>(null);
  const [cameraAuto, setCameraAuto] = useState(true);

  const [config, setConfig] = useState<StudioConfig | null>(null);
  const [tab, setTab] = useState<TabId>('code');
  const [status, setStatus] = useState<{ kind: 'idle' | 'ok' | 'err'; msg: string }>(
    { kind: 'idle', msg: 'Loading studio…' },
  );
  const [isBooting, setIsBooting] = useState(true);
  const [shareOpen, setShareOpen] = useState(false);
  // The debug side: the overlay on every set and the events panel beside the
  // canvas. Recording starts at mount so the panel shows the round that made
  // you reach for it; the overlay is drawn only while the toggle is on.
  const debugRef = useRef<RecipeDebugHandle | null>(null);
  const [debugOn, setDebugOn] = useState(false);
  const [groups, setGroups] = useState<readonly LayerGroup[]>(DEFAULT_GROUPS);
  const [eventsTick, setEventsTick] = useState(0);
  const [mounted, setMounted] = useState(false);
  // Speed selector. Populated from `reelSet.speed.profileNames` on every
  // Run so the segmented control reflects whatever the user's builder
  // registered. `.speed('mySpeed', ...)` in user code shows up
  // automatically. Empty until the first successful Run.
  const [speeds, setSpeeds] = useState<string[]>([]);
  const [speedName, setSpeedName] = useState<string>('normal');
  // The explanation layer (plaques, outlines drawn through `readout`). Off
  // here by default: Studio is for the mechanic, the docs are for the notes.
  const [readouts, setReadoutsOn] = useState(false);

  // Latched boot flag. keep the skeleton on screen for at least 250 ms
  // after first paint so very fast IDB+atlas loads don't flash a 1-frame
  // skeleton. Mirrors RecipeRunner's pattern.
  const showSkeleton = useMinDisplay(isBooting, 250);
  // Set when a recipe link (#code=...) arrives and we already have saved work
  // in IDB. opens the overwrite/preview/cancel modal. While non-null the
  // user hasn't decided yet; the persisted config stays untouched.
  const [pendingHashCode, setPendingHashCode] = useState<string | null>(null);
  // Set when an incoming recipe should auto-run as soon as boot completes
  // and the new code is in `config`. Set in three places:
  //   1. boot effect, when a #code= hash arrives with no prior work
  //   2. Replace action in the RecipePrompt modal
  //   3. Preview action in the RecipePrompt modal
  // Cancel doesn't set it (the user kept their existing code; they didn't
  // ask to run anything).
  const [pendingAutoRun, setPendingAutoRun] = useState<boolean>(false);
  // True while previewing a recipe loaded via "Preview only". disables the
  // debounced save effect so the user's saved Studio code in IDB is preserved.
  const [isEphemeral, setIsEphemeral] = useState(false);

  // The overlay follows the toggle and the layer groups; the panel follows
  // the toggle through the layout below. A refit after either: the overlay's
  // panels sit under the mask and grow the set's bounds.
  useEffect(() => {
    const d = debugRef.current;
    if (!d) return;
    if (debugOn) d.showOverlay(groups);
    else d.hideOverlay();
    fitRef.current?.();
  }, [debugOn, groups, mounted]);

  // ── Load persisted config + boot Pixi ──────────────────────────────
  useEffect(() => {
    let cancelled = false;

    (async () => {
      const host = canvasHostRef.current;
      if (!host) return;

      const persisted = await loadConfig().catch(() => null);
      const hash = consumeHashCode();
      const hashCode = hash?.code ?? null;
      if (hash?.debug) setDebugOn(true);
      const hasPriorWork = !!(persisted && (persisted.code || persisted.symbols.length > 0));

      // Three landing states:
      //   1. hash + prior work → load persisted as initial; prompt user to pick
      //      replace / preview-only / cancel before applying the hash code.
      //   2. hash + no prior work → use the hash code directly (first
      //      visit), persistence kicks in via the debounced save effect.
      //   3. no hash → normal flow.
      let cfg: StudioConfig;
      if (hashCode && hasPriorWork) {
        cfg = persisted!;
        setPendingHashCode(hashCode);
      } else if (hashCode) {
        cfg = { code: hashCode, symbols: persisted?.symbols ?? [] };
        setPendingAutoRun(true);
      } else {
        cfg = persisted && persisted.code
          ? persisted
          : { code: DEFAULT_CODE, symbols: persisted?.symbols ?? [] };
      }
      if (cancelled) return;
      setConfig(cfg);

      const app = new Application();
      await app.init({
        backgroundAlpha: 0,
        antialias: true,
        resizeTo: host,
        resolution: Math.min(window.devicePixelRatio, 2),
        autoDensity: true,
      });
      if (cancelled) { app.destroy(true, { children: true }); return; }

      try { gsap.ticker.remove(gsap.updateRoot); } catch { /* ignore */ }
      app.ticker.add((t) => gsap.updateRoot(t.lastTime / 1000));

      host.innerHTML = '';
      host.appendChild(app.canvas);

      envRef.current = { app };
      setIsBooting(false);
      setStatus({ kind: 'idle', msg: 'Press Run to mount the reels.' });
    })();

    // Refit whenever the canvas pane changes size. PixiJS's `resizeTo: host`
    // only listens on window resize; CSS layout swaps (the debug pane
    // toggle, future panel drags) leave the renderer with stale dimensions.
    // ResizeObserver fires for all of those.
    const host = canvasHostRef.current;
    let observer: ResizeObserver | null = null;
    if (host && typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => {
        const env = envRef.current;
        if (!env) return;
        try { env.app.resize(); } catch { /* ignore */ }
        fitRef.current?.();
      });
      observer.observe(host);
    }

    return () => {
      cancelled = true;
      observer?.disconnect();
      teardownRun();
      if (envRef.current) {
        try { envRef.current.app.destroy(true, { children: true }); } catch { /* ignore */ }
        envRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Persist config changes (debounced) ─────────────────────────────
  // Skip while previewing a recipe (`isEphemeral`) so the user's saved
  // Studio code in IDB stays intact until they explicitly save.
  useEffect(() => {
    if (!config || isEphemeral) return;
    const handle = setTimeout(() => {
      void saveConfig(config).catch(() => { /* persistence is best-effort */ });
    }, 300);
    return () => clearTimeout(handle);
  }, [config, isEphemeral]);

  function setCode(next: string): void {
    setConfig((c) => (c ? { ...c, code: next } : c));
  }

  function teardownRun(): void {
    try { cleanupRef.current?.(); } catch { /* ignore */ }
    try { reelSetRef.current?.destroy(); } catch { /* ignore */ }
    debugRef.current?.detach();
    debugRef.current = null;
    setMounted(false);
    reelSetRef.current = null;
    cleanupRef.current = null;
    fitRef.current = null;
    cameraRef.current?.destroy();
    cameraRef.current = null;
    mountedRef.current = false;
    // The stage belongs to the recipe: it added its root and its tap
    // listener there. A new run starts from an empty one.
    const stage = envRef.current?.app.stage;
    if (stage) {
      stage.removeAllListeners('pointertap');
      stage.removeChildren();
    }
    if (lastInjectablesRef.current) {
      revokeBlobUrls(lastInjectablesRef.current.blobUrls);
      lastInjectablesRef.current = null;
    }
  }

  // ── Run: apply config → transpile code → exec → mount ──────────────
  async function run(): Promise<void> {
    const env = envRef.current;
    if (!env || !config) return;

    teardownRun();

    let injectables: StudioInjectables;
    try {
      injectables = await applyStudioConfig(config);
    } catch (e) {
      setStatus({ kind: 'err', msg: `Asset error: ${(e as Error).message}` });
      return;
    }
    lastInjectablesRef.current = injectables;

    let built: BuildResult;
    try {
      setReadouts(readouts);
      // The module loader is shared with RecipeRunner and ShareViewer, so a
      // recipe opened in Studio resolves exactly the imports it resolved in
      // the docs. Studio only swaps two things in: `createAssets` hands out
      // an atlas with the Symbols-tab uploads folded in (ids collide ->
      // uploads win), and `ReelSetBuilder` becomes the subclass that applies
      // the tab's per-symbol flags.
      built = await runRecipeModule(config.code, {
        app: env.app,
        userSymbols: injectables.userSymbols,
        userSymbolData: injectables.userSymbolData,
      }, {
        overrides: {
          'pixi-reels': { ReelSetBuilder: makeStudioReelSetBuilder(injectables.userSymbolData) },
          '@pixi-reels/kit': { createAssets: () => studioAssets(injectables.textures) },
        },
      });
    } catch (e) {
      setStatus({ kind: 'err', msg: `${e instanceof SyntaxError ? 'Compile' : 'Runtime'} error: ${(e as Error).message}` });
      return;
    }

    built ??= {};
    cleanupRef.current = built.cleanup ?? null;
    mountedRef.current = true;
    debugRef.current = attachRecipeDebug(
      { app: env.app, reelSet: built.reelSet ?? null, board: built.board?.events ?? null },
      () => setEventsTick((n) => n + 1),
    );

    if (!built.reelSet) {
      setMounted(true);
      setStatus({ kind: 'ok', msg: 'Mounted. Tap the canvas to play it.' });
      return;
    }

    const reelSet = built.reelSet;
    if (!(built.stage ?? reelSet).parent) {
      setStatus({ kind: 'err', msg: OFF_STAGE });
      return;
    }
    enableDebug(reelSet);

    // The camera fits the composition root when the code returns one (a
    // banner set above a grid), so every set scales and centres together,
    // and keeps fitting it as its bounds change until the user zooms or pans.
    const camera = attachCamera(env.app, built.stage ?? reelSet, {
      padding: 24,
      bottomStrip: CUE_STRIP,
      onAutoChange: setCameraAuto,
    });
    cameraRef.current = camera;
    setCameraAuto(true);
    // The boot useEffect's ResizeObserver and the debug pane toggle call
    // through this ref; a user's own zoom or pan is left alone.
    fitRef.current = () => camera.refit();

    reelSetRef.current = reelSet;
    setMounted(true);

    // Sync the speed selector with whatever the user's builder registered.
    // If the previously-selected name still exists we keep it (so toggling
    // turbo and re-Running doesn't snap back to normal); otherwise fall
    // back to the engine's active profile.
    try {
      const names = reelSet.speed.profileNames;
      setSpeeds(names);
      const next = names.includes(speedName) ? speedName : reelSet.speed.activeName;
      if (next !== speedName) setSpeedName(next);
      if (next !== reelSet.speed.activeName) reelSet.setSpeed(next);
    } catch { /* ignore. builder didn't register any profiles */ }

    setStatus({
      kind: 'ok',
      msg: `Mounted. ${reelSet.reels.length} reel${reelSet.reels.length === 1 ? '' : 's'} × ${reelSet.reels[0]?.symbols.length ?? 0} slots (incl. buffers).`,
    });
  }

  function handleSpeedChange(name: string): void {
    setSpeedName(name);
    try { reelSetRef.current?.setSpeed(name); } catch { /* ignore. profile missing */ }
  }

  // Cmd/Ctrl+Enter triggers Run from the Code tab.
  useEffect(() => {
    if (tab !== 'code') return;
    const h = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        e.preventDefault();
        void run();
      }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, config]);

  // Auto-run a freshly applied recipe once boot is done and the new code
  // has reached `config`. Fires once per pending request; cleared
  // immediately so a manual config change later doesn't re-trigger.
  useEffect(() => {
    if (!pendingAutoRun || isBooting || !envRef.current || !config) return;
    setPendingAutoRun(false);
    void run();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingAutoRun, isBooting, config, readouts]);

  // ── Recipe-prompt actions ──────────────────────────────────────────
  function applyHashCode(code: string, ephemeral: boolean): void {
    setConfig((c) => (c ? { ...c, code } : c));
    setIsEphemeral(ephemeral);
    setPendingHashCode(null);
    setTab('code');
    // Recipes are meant to be seen running, not just read. Schedule an
    // auto-run that fires once the next render's `config` has propagated
    // and boot is complete.
    setPendingAutoRun(true);
  }
  // Exit preview: reload the saved config from IDB so the recipe code in
  // memory is discarded. Re-runs Pixi-side teardown on next Run.
  async function discardPreview(): Promise<void> {
    const persisted = await loadConfig().catch(() => null);
    const cfg = persisted && persisted.code
      ? persisted
      : { code: DEFAULT_CODE, symbols: persisted?.symbols ?? [] };
    setConfig(cfg);
    setIsEphemeral(false);
  }
  // Flip ephemeral off so the debounced save effect picks up the current
  // (recipe) code and writes it to IDB on the next change tick.
  function savePreviewAsStudio(): void {
    setIsEphemeral(false);
  }

  return (
    // The workbench takes the viewport under the nav: the code on the left,
    // the reels in the middle at whatever size the window gives them, and
    // the events panel on the right while debug is on. Below `lg` the three
    // stack and the page scrolls.
    <div className="fixed inset-x-0 top-14 bottom-0 z-40 flex flex-col gap-3 overflow-y-auto bg-background p-3 lg:overflow-hidden">
      {isEphemeral && (
        <div className="flex items-center gap-2 rounded-sm border border-border bg-card px-3 py-2 text-xs text-muted-foreground">
          <Eye size={13} className="flex-shrink-0 text-brand-text" />
          <span>Previewing a recipe. changes won't be saved to your Studio.</span>
          <button
            type="button"
            onClick={savePreviewAsStudio}
            className="ml-auto rounded-sm border border-foreground/60 px-2 py-0.5 font-semibold text-foreground transition-colors hover:bg-secondary/60"
          >
            Save to my Studio
          </button>
          <button
            type="button"
            onClick={() => void discardPreview()}
            className="rounded-sm border border-border px-2 py-0.5 text-muted-foreground transition-colors hover:text-foreground"
          >
            Discard
          </button>
        </div>
      )}

      <div
        className={cn(
          'grid flex-1 grid-cols-1 gap-3 lg:min-h-0',
          debugOn
            ? 'lg:grid-cols-[minmax(320px,2fr)_minmax(0,3fr)_minmax(300px,1fr)]'
            : 'lg:grid-cols-[minmax(340px,2fr)_minmax(0,3fr)]',
        )}
      >
      {/* ── Editor pane ─── */}
      <div className="flex min-h-[420px] flex-col overflow-hidden rounded-sm border border-border bg-card lg:order-1 lg:min-h-0">
        {/* Tab strip */}
        <div className="flex items-center gap-1 border-b border-border/60 bg-background/40 px-2 pt-2">
          <TabButton active={tab === 'code'} onClick={() => setTab('code')} icon={<Code2 size={12} />}>
            Code
          </TabButton>
          <TabButton active={tab === 'symbols'} onClick={() => setTab('symbols')} icon={<Boxes size={12} />}>
            Symbols
            {config && config.symbols.length > 0 && (
              <span className="ml-1.5 rounded-sm bg-muted px-1.5 py-0.5 text-[10px] font-mono text-muted-foreground">
                {config.symbols.length}
              </span>
            )}
          </TabButton>

          <div className="ml-auto flex items-center gap-2 pb-2">
            <button
              type="button"
              onClick={() => void run()}
              disabled={isBooting || !config}
              className="inline-flex items-center gap-1.5 rounded-sm bg-brand px-3 py-1.5 text-xs font-semibold text-brand-foreground transition-[transform,background-color] duration-[133ms] hover:bg-brand/90 active:scale-[0.97] disabled:opacity-50"
            >
              <Play size={12} strokeWidth={2.5} /> Run
              <KbdChord className="ml-1">
                {typeof navigator !== 'undefined' && navigator.platform.toLowerCase().includes('mac')
                  ? <Kbd icon="cmd" />
                  : <Kbd>Ctrl</Kbd>}
                <Kbd icon="enter" />
              </KbdChord>
            </button>
            <button
              type="button"
              onClick={() => setCode(DEFAULT_CODE)}
              className="inline-flex items-center gap-1.5 rounded-sm border border-border bg-transparent px-2.5 py-1.5 text-xs text-muted-foreground hover:text-foreground"
              title="Reset code to the default template"
            >
              <RotateCcw size={12} strokeWidth={2.5} />
            </button>
            <button
              type="button"
              onClick={() => setShareOpen(true)}
              disabled={!config || config.symbols.length === 0}
              className="inline-flex items-center gap-1.5 rounded-sm border border-border bg-transparent px-2.5 py-1.5 text-xs text-muted-foreground hover:text-foreground disabled:opacity-50"
              title="Share this studio. uploads encrypted to the share-api, gives you a link"
              aria-label="Share"
            >
              <Share2 size={12} strokeWidth={2.5} />
            </button>
          </div>
        </div>

        {/* Tab body */}
        {tab === 'code' && (
          <div className="min-h-0 flex-1">
            {config ? (
              <Editor
                defaultLanguage="typescript"
                value={config.code}
                onChange={(v) => setCode(v ?? '')}
                theme="vs-dark"
                loading={<EditorSkeleton />}
                options={{
                  fontSize: 13,
                  minimap: { enabled: false },
                  scrollBeyondLastLine: false,
                  tabSize: 2,
                  renderWhitespace: 'selection',
                  padding: { top: 10, bottom: 10 },
                }}
                onMount={(_editor, monaco) => {
                  // The imports (pixi-reels, @pixi-reels/kit, ...) resolve at
                  // Run through the module loader, not through anything
                  // Monaco can see, so semantic diagnostics would produce a
                  // sea of red squiggles on every import. The code is
                  // transpiled at Run via sucrase (types stripped, no
                  // type-checking), so these errors aren't real. silence
                  // them here. Syntax errors still surface.
                  monaco.languages.typescript.typescriptDefaults.setDiagnosticsOptions({
                    noSemanticValidation: true,
                    noSyntaxValidation: false,
                  });
                }}
              />
            ) : (
              <EditorSkeleton />
            )}
          </div>
        )}

        {tab === 'symbols' && (
          <div className="min-h-0 flex-1">
            {config ? <SymbolsTab config={config} onChange={setConfig} /> : <EditorSkeleton />}
          </div>
        )}
      </div>

      {/* ── Canvas pane ─── */}
      <div
        data-state={isBooting ? 'loading' : status.kind === 'err' ? 'error' : mounted ? 'ready' : 'idle'}
        className="flex min-h-[480px] flex-col overflow-hidden rounded-sm border border-border bg-card lg:order-2 lg:min-h-0"
      >
        <div className="relative flex-1">
          <div ref={canvasHostRef} className="h-full w-full bg-stage" />
          {showSkeleton && <CanvasSkeleton label="Loading studio…" />}
          {mounted && reelSetRef.current && (
            <div
              role="group"
              aria-label="View"
              className="absolute right-3 top-3 inline-flex items-center gap-0.5 rounded-sm border border-border/70 bg-background/80 p-0.5"
            >
              <button
                type="button"
                onClick={() => cameraRef.current?.zoomBy(1 / 1.25)}
                aria-label="Zoom out"
                title="Zoom out (or scroll on the canvas)"
                className="rounded-sm p-1.5 text-muted-foreground transition-colors hover:text-foreground"
              >
                <ZoomOut size={14} strokeWidth={2.25} />
              </button>
              <button
                type="button"
                onClick={() => cameraRef.current?.zoomBy(1.25)}
                aria-label="Zoom in"
                title="Zoom in (or scroll on the canvas)"
                className="rounded-sm p-1.5 text-muted-foreground transition-colors hover:text-foreground"
              >
                <ZoomIn size={14} strokeWidth={2.25} />
              </button>
              <button
                type="button"
                onClick={() => cameraRef.current?.fit()}
                aria-pressed={cameraAuto}
                aria-label="Fit to view"
                title={cameraAuto ? 'Fitting the reels to the view. Drag to pan, scroll to zoom.' : 'Fit the reels to the view again'}
                className={cn(
                  'rounded-sm p-1.5 transition-colors',
                  cameraAuto ? 'text-muted-foreground/50' : 'bg-primary text-primary-foreground',
                )}
              >
                <Maximize2 size={14} strokeWidth={2.25} />
              </button>
            </div>
          )}
          {speeds.length > 1 && (
            <div
              role="radiogroup"
              aria-label="Spin speed"
              className={cn(
                'absolute bottom-3 left-3 inline-flex items-center gap-0.5 rounded-sm',
                'border border-border/70 bg-background/80 p-0.5 pl-2',
              )}
            >
              <Gauge size={12} strokeWidth={2.25} className="mr-1 flex-shrink-0 text-muted-foreground" />
              {speeds.map((name) => (
                <button
                  key={name}
                  type="button"
                  role="radio"
                  aria-checked={speedName === name}
                  onClick={() => handleSpeedChange(name)}
                  className={cn(
                    'rounded-sm px-2.5 py-1 text-[10px] font-mono uppercase tracking-wide transition-colors',
                    speedName === name
                      ? 'bg-primary text-primary-foreground'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {name}
                </button>
              ))}
            </div>
          )}
          <div className="absolute bottom-3 right-3 flex items-center gap-1.5">
          {debugOn && (
            <div className="inline-flex h-10 items-center gap-0.5 rounded-sm border border-border/70 bg-background/80 p-0.5" role="group" aria-label="Overlay layers">
              {(Object.keys(LAYER_GROUPS) as LayerGroup[]).map((group) => (
                <button
                  key={group}
                  type="button"
                  onClick={() => setGroups((g) => (g.includes(group) ? g.filter((x) => x !== group) : [...g, group]))}
                  aria-pressed={groups.includes(group)}
                  className={cn(
                    'rounded-sm px-2 py-1 font-mono text-[10px] uppercase tracking-wide transition-colors',
                    groups.includes(group) ? 'bg-foreground text-background' : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {group}
                </button>
              ))}
            </div>
          )}
          <button
            type="button"
            onClick={() => setDebugOn((v) => !v)}
            disabled={!mounted}
            aria-pressed={debugOn}
            aria-label={debugOn ? 'Hide debug' : 'Show debug'}
            title={debugOn ? 'Hide the overlay and the events panel' : 'Draw the overlay on every set and open the events panel'}
            className={cn(
              'inline-flex h-10 items-center gap-1.5 rounded-sm border px-2.5 font-mono text-[10px] uppercase tracking-wide',
              'transition-[transform,background-color,color] duration-[133ms] active:scale-[0.97] disabled:opacity-50',
              debugOn
                ? 'border-foreground bg-foreground text-background'
                : 'border-border/70 bg-background/80 text-muted-foreground hover:text-foreground',
            )}
          >
            <Bug size={12} strokeWidth={2.25} />
            Debug
          </button>
          <button
            type="button"
            onClick={() => { setReadoutsOn((v) => !v); if (mountedRef.current) setPendingAutoRun(true); }}
            aria-pressed={readouts}
            title={readouts ? 'Hide the recipe\'s plaques and outlines (re-runs)' : 'Show the recipe\'s plaques and outlines (re-runs)'}
            className={cn(
              'inline-flex h-10 items-center gap-1.5 rounded-sm border px-2.5 font-mono text-[10px] uppercase tracking-wide',
              'transition-[transform,background-color,color] duration-[133ms] active:scale-[0.97]',
              readouts
                ? 'border-foreground bg-foreground text-background'
                : 'border-border/70 bg-background/80 text-muted-foreground hover:text-foreground',
            )}
          >
            <MessageSquare size={12} strokeWidth={2.25} />
            Readouts
          </button>
          </div>
        </div>
        <div className="flex items-start gap-2 border-t border-border/60 bg-background/40 px-3 py-2 text-xs">
          {status.kind === 'err' ? (
            <AlertCircle size={13} className="mt-0.5 flex-shrink-0 text-destructive" />
          ) : status.kind === 'ok' ? (
            <CheckCircle2 size={13} className="mt-0.5 flex-shrink-0 text-brand-text" />
          ) : (
            <div className="mt-0.5 h-[13px] w-[13px] flex-shrink-0 rounded-full border border-muted-foreground/40" />
          )}
          <span className={status.kind === 'err' ? 'text-destructive' : 'text-muted-foreground'}>
            {isBooting ? 'Loading studio…' : status.msg}
          </span>
        </div>
      </div>


      {/* ── Events pane ─── */}
      {debugOn && (
        <EventsPanel
          entries={debugRef.current?.entries ?? []}
          tick={eventsTick}
          onClear={() => debugRef.current?.clearEvents()}
          className="h-[320px] rounded-sm border border-border lg:order-3 lg:h-auto lg:min-h-0"
        />
      )}
      </div>

      {shareOpen && config && (
        <ShareDialog config={config} onClose={() => setShareOpen(false)} />
      )}

      {pendingHashCode !== null && (
        <RecipePrompt
          onCancel={() => setPendingHashCode(null)}
          onReplace={() => applyHashCode(pendingHashCode, false)}
          onPreview={() => applyHashCode(pendingHashCode, true)}
        />
      )}
    </div>
  );
}

// ── Subcomponents ───────────────────────────────────────────────────

interface TabButtonProps {
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  children: React.ReactNode;
}

function TabButton({ active, onClick, icon, children }: TabButtonProps): JSX.Element {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'inline-flex items-center gap-1.5 border-b-2 px-3 py-2 font-mono text-[11px] uppercase tracking-[0.14em] transition-colors',
        active
          ? 'border-brand font-medium text-foreground'
          : 'border-transparent text-muted-foreground hover:text-foreground',
      )}
    >
      {icon}
      {children}
    </button>
  );
}

// Code-line placeholder shown in the editor pane while:
//   (1) the persisted StudioConfig is still loading from IndexedDB
//   (2) Monaco's own worker bundle is still downloading
// Matches Monaco's `vs-dark` background so the swap is invisible. Pulse
// delays stagger top-to-bottom so the eye sees motion rather than a
// static grey block.
const EDITOR_LINE_WIDTHS = [38, 64, 28, 80, 52, 58, 22, 72, 44, 78, 50, 34, 60, 26, 70];

function EditorSkeleton(): JSX.Element {
  return (
    <div
      className="flex h-full w-full overflow-hidden bg-[#1e1e1e]"
      role="status"
      aria-label="Loading editor"
    >
      <div className="flex w-10 flex-col gap-2.5 py-3 pr-2" aria-hidden>
        {EDITOR_LINE_WIDTHS.map((_, i) => (
          <div
            key={i}
            className="h-2.5 w-2.5 self-end rounded-sm bg-white/10 animate-pulse"
            style={{ animationDelay: `${i * 70}ms` }}
          />
        ))}
      </div>
      <div className="flex flex-1 flex-col gap-2.5 py-3 pl-2 pr-4" aria-hidden>
        {EDITOR_LINE_WIDTHS.map((w, i) => (
          <div
            key={i}
            className="h-2.5 rounded-sm bg-white/10 animate-pulse"
            style={{ width: `${w}%`, animationDelay: `${i * 70}ms` }}
          />
        ))}
      </div>
    </div>
  );
}

interface RecipePromptProps {
  onCancel: () => void;
  onReplace: () => void;
  onPreview: () => void;
}

function RecipePrompt({ onCancel, onReplace, onPreview }: RecipePromptProps): JSX.Element {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog">
      <div className="w-full max-w-md overflow-hidden rounded-sm border border-border bg-card">
        <div className="flex items-center justify-between border-b border-border/60 px-4 py-3">
          <div className="text-sm font-semibold">Open recipe in Studio?</div>
          <button
            type="button"
            onClick={onCancel}
            className="rounded-sm p-1 text-muted-foreground hover:text-foreground"
            aria-label="Cancel"
          >
            <X size={14} />
          </button>
        </div>
        <div className="space-y-3 p-4 text-sm">
          <p className="text-muted-foreground">
            You already have code saved in Studio. Replace it with the recipe, or load
            the recipe as a read-only preview without touching your saved code.
          </p>
          <div className="flex flex-col gap-2 pt-1">
            <button
              type="button"
              onClick={onReplace}
              className="inline-flex items-center justify-center gap-1.5 rounded-sm bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground transition-[transform,background-color] duration-[133ms] hover:bg-primary/90 active:scale-[0.97]"
            >
              Replace saved code
            </button>
            <button
              type="button"
              onClick={onPreview}
              className="inline-flex items-center justify-center gap-1.5 rounded-sm border border-border bg-transparent px-3 py-2 text-xs text-foreground hover:bg-secondary/50"
            >
              <Eye size={12} /> Preview only. don't save
            </button>
            <button
              type="button"
              onClick={onCancel}
              className="inline-flex items-center justify-center gap-1.5 rounded-sm border border-border/60 bg-transparent px-3 py-2 text-xs text-muted-foreground hover:text-foreground"
            >
              Cancel
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

