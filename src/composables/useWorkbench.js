//                _
//               | |
//   _____      _| | _____  ___ _ __
//  / __\ \ /\ / / |/ / _ \/ _ \ '_ \
//  \__ \\ V  V /|   <  __/  __/ |_) |
//  |___/ \_/\_/ |_|\_\___|\___| .__/
//                             | |
//                             |_|
// https://github.com/swkeep

// Composition root for the workbench. Each feature area lives in its own
// composable; this hook builds the shared context and owns the mount/dispose
// lifecycle of the whole editor.
import { pinia, useWorkbenchStore } from "../stores/workbench.js";
import { initEmulator } from "../emulator.js";
import { useDialogs } from "./useDialogs.js";
import { useGuide } from "./useGuide.js";
import { useShell } from "./useShell.js";
import { useEditor } from "./useEditor.js";
import { useFileTree } from "./useFileTree.js";
import { useBoard } from "./useBoard.js";
import { useBoardTransfer } from "./useBoardTransfer.js";
import { useDeviceStats } from "./useDeviceStats.js";
import { useBoardTools } from "./useBoardTools.js";
import { useLayout } from "./useLayout.js";
import { useMenus } from "./useMenus.js";

export function useWorkbench(rootRef) {
  const store = useWorkbenchStore(pinia);
  const scope = () => rootRef?.value || document;
  // Only the CodeMirror host still needs a raw lookup; everything else is rendered by components.
  const $ = (selector) => scope().querySelector(selector);

  // Shared context. Composables and components resolve each other through it,
  // so cross-cutting actions never need a circular import.
  const ctx = { store, $ };

  ctx.dialogs = useDialogs();
  ctx.guide = useGuide(ctx);
  ctx.shell = useShell(ctx);
  ctx.editor = useEditor(ctx);
  ctx.tree = useFileTree(ctx);

  // Board features are composed into the single ctx.board facade that the
  // components already use, while each controller keeps its own state/timers.
  const transfer = useBoardTransfer();
  const stats = useDeviceStats(ctx);
  const tools = useBoardTools(ctx);
  const board = useBoard(ctx, { transfer, stats });
  ctx.board = { ...transfer, ...stats, ...tools, ...board };

  ctx.layout = useLayout(ctx);
  ctx.menus = useMenus(ctx);

  let mounted = false;

  function mount() {
    if (mounted) return;
    mounted = true;
    ctx.layout.mount();
    ctx.guide.mount();
    ctx.editor.mount();
    ctx.menus.mount();

    initEmulator({
      getCode: () => store.docs.get(store.activeKey)?.content ?? "",
      getLabel: () => store.docs.get(store.activeKey)?.label || "main.py",
    });

    ctx.board.boot();
  }

  function dispose() {
    if (!mounted) return;
    mounted = false;
    ctx.menus.dispose();
    ctx.board.dispose();
    ctx.editor.dispose();
    ctx.shell.dispose();
    ctx.guide.dispose();
    ctx.layout.dispose();
  }

  return { store, ctx, mount, dispose };
}
