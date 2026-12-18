import { slots, Sync, tabs, type Workspace } from "./workspace";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { homeDir } from "@tauri-apps/api/path";
import { openPath, openUrl } from "@tauri-apps/plugin-opener";
import { FitAddon } from "@xterm/addon-fit";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { Terminal, type ILink } from "@xterm/xterm";
import {
  applyPokeUiTheme,
  pokeCharacterThemes,
  type CharacterId,
  type PokeCharacterTheme
} from "./characterThemes";
import { defaultAppConfig, type AppConfig } from "./appConfig";
import "@xterm/xterm/css/xterm.css";

type AttentionState = "not_now" | "needs_you";

type Character = {
  id: CharacterId;
  name: string;
  primary: string;
  images: {
    icon: string;
    idle: string;
    needsYou: string;
  };
  theme: PokeCharacterTheme["theme"];
};

type TerminalSession = {
  id: string;
  title: string;
  attention: AttentionState;
  characterId: CharacterId;
  lastOutputAt: number | null;
};

type SessionOutput = {
  id: string;
  data: number[];
};

type SessionExit = {
  id: string;
  code: number | null;
};

type ExternalCharacterDefinition = {
  id: CharacterId;
  name: string | null;
  primary: string | null;
  terminalBackground: string | null;
  loadError: string | null;
  iconPath: string | null;
  idlePath: string | null;
  needsYouPath: string | null;
};

type ExternalCharacterDefinitions = {
  configDir: string;
  charactersDir: string;
  characters: ExternalCharacterDefinition[];
};

type DroppedFile = File & {
  path?: string;
};

type TerminalSurfaceProps = {
  local: boolean;
  active: boolean;
  character: Character;
  config: AppConfig;
  onExit: (sessionId: string) => void;
  onOutput: (sessionId: string) => void;
  onTerminalReady: (sessionId: string, terminal: Terminal | null) => void;
  session: TerminalSession;
};

type SwitchOverlay = {
  id: number;
  character: Character;
};

type LocalLinkPreview = {
  kind: "directory" | "image" | "text" | "unknown";
  title: string;
  subtitle: string;
  mimeType: string | null;
  data: number[] | null;
  lines: string[] | null;
  entries: string[] | null;
};

const quietThresholdMs = 5000;
const skinBasePath = "/skins/default-poke-crew/characters";
const minTerminalFontSize = 10;
const maxTerminalFontSize = 32;
const terminalInputEncoder = new TextEncoder();
const terminalLinkPattern =
  /(^|[\s([{<])((?:(?:https?:\/\/|file:\/\/|www\.)[^\s<>"'`]+|(?:(?:localhost|(?:\d{1,3}\.){3}\d{1,3}|\[[0-9a-fA-F:.]+\]):\d{1,5})(?:\/[^\s<>"'`]*)?|(?:~\/|\/)[^\s<>"'`]+))/gi;
const trailingUrlPunctuation = /[),.;:!?}\]>]+$/;
const localLinkPreviewCache = new Map<string, LocalLinkPreview>();
let localLinkPreviewTimer: number | null = null;
let localLinkPreviewRequestId = 0;
let localLinkPreviewElement: HTMLDivElement | null = null;
let localLinkPreviewObjectUrl: string | null = null;

function spriteCharacter(id: CharacterId): Character {
  const basePath = `${skinBasePath}/${id}`;
  const characterTheme = pokeCharacterThemes[id] ?? pokeCharacterThemes.mugi;

  return {
    id,
    name: characterTheme.name,
    primary: characterTheme.primary,
    images: {
      icon: `${basePath}/icon_32x32.png`,
      idle: `${basePath}/idle_32x32_6f.png`,
      needsYou: `${basePath}/needs_you_32x32_8f.png`
    },
    theme: characterTheme.theme
  };
}

const defaultCharacters: Character[] = [
  spriteCharacter("mugi"),
  spriteCharacter("rune"),
  spriteCharacter("kiku"),
  spriteCharacter("sora"),
  spriteCharacter("nagi"),
  spriteCharacter("yuzu"),
  spriteCharacter("haru"),
  spriteCharacter("kiri")
];

function getCharacter(characterId: string, characters: Character[]) {
  if (characterId === "void") return { ...spriteCharacter("void"), name: "Void" };
  return characters.find((character) => character.id === characterId) ?? characters[0];
}

function getRandomCharacterId(candidates: Character[]) {
  return candidates[Math.floor(Math.random() * candidates.length)].id;
}

function getNextCharacterId(sessions: TerminalSession[] = [], characters: Character[] = defaultCharacters) {
  const used = new Set(sessions.map((session) => session.characterId));
  const unusedCharacters = characters.filter((character) => !used.has(character.id));
  return getRandomCharacterId(unusedCharacters.length > 0 ? unusedCharacters : characters);
}

function createTerminal(config: AppConfig) {
  return new Terminal({
    allowProposedApi: true,
    cursorBlink: true,
    fontFamily: 'Menlo, Monaco, Consolas, "Liberation Mono", monospace',
    fontSize: config.terminal.fontSize,
    lineHeight: 1.2,
    theme: defaultCharacters[0].theme.xterm
  });
}

function withExternalCharacterDefinitions(
  characters: Character[],
  externalDefinitions: ExternalCharacterDefinitions
) {
  const definitionsById = new Map(externalDefinitions.characters.map((definition) => [definition.id, definition]));
  const cacheToken = encodeURIComponent(String(Date.now()));
  const nextCharacters = characters.map((character) =>
    mergeExternalCharacterDefinition(character, definitionsById.get(character.id), cacheToken)
  );
  const defaultIds = new Set(characters.map((character) => character.id));

  for (const definition of externalDefinitions.characters) {
    if (defaultIds.has(definition.id)) {
      continue;
    }

    const externalCharacter = createExternalCharacter(definition, cacheToken);
    if (externalCharacter) {
      nextCharacters.push(externalCharacter);
    }
  }

  return nextCharacters;
}

function mergeExternalCharacterDefinition(
  character: Character,
  definition: ExternalCharacterDefinition | undefined,
  cacheToken: string
) {
  if (!definition) {
    return character;
  }

  const primary = definition.primary ?? character.primary;
  const terminalBackground = definition.terminalBackground;

  return {
    ...character,
    name: definition.name ?? character.name,
    primary,
    images: mergeCharacterImages(character.images, definition, cacheToken),
    theme: applyCharacterThemeOverrides(character.theme, primary, terminalBackground)
  };
}

function createExternalCharacter(definition: ExternalCharacterDefinition, cacheToken: string): Character {
  const baseCharacter = definition.loadError ? spriteCharacter("void") : defaultCharacters[0];
  const primary = definition.primary ?? baseCharacter.primary;

  return {
    id: definition.id,
    name: definition.name ?? definition.id,
    primary,
    images: {
      icon: definition.iconPath
        ? `${convertFileSrc(definition.iconPath)}?v=${cacheToken}`
        : baseCharacter.images.icon,
      idle: definition.idlePath
        ? `${convertFileSrc(definition.idlePath)}?v=${cacheToken}`
        : baseCharacter.images.idle,
      needsYou: definition.needsYouPath
        ? `${convertFileSrc(definition.needsYouPath)}?v=${cacheToken}`
        : baseCharacter.images.needsYou
    },
    theme: applyCharacterThemeOverrides(
      baseCharacter.theme,
      primary,
      definition.terminalBackground ?? baseCharacter.theme.xterm.background
    )
  };
}

function mergeCharacterImages(
  images: Character["images"],
  definition: ExternalCharacterDefinition,
  cacheToken: string
) {
  return {
    icon: definition.iconPath ? `${convertFileSrc(definition.iconPath)}?v=${cacheToken}` : images.icon,
    idle: definition.idlePath ? `${convertFileSrc(definition.idlePath)}?v=${cacheToken}` : images.idle,
    needsYou: definition.needsYouPath
      ? `${convertFileSrc(definition.needsYouPath)}?v=${cacheToken}`
      : images.needsYou
  };
}

function applyCharacterThemeOverrides(
  theme: Character["theme"],
  primary: string,
  terminalBackground: string | null
) {
  const nextTerminalBackground = terminalBackground ?? theme.xterm.background;

  return {
    xterm: {
      ...theme.xterm,
      background: nextTerminalBackground,
      cursor: primary,
      cursorAccent: nextTerminalBackground
    },
    ui: {
      ...theme.ui,
      terminalBackground: nextTerminalBackground,
      tabBackground: nextTerminalBackground,
      activeTabBackground: nextTerminalBackground,
      activeTabBorder: primary,
      overlayBorder: primary,
      focusRing: primary
    }
  };
}

function getDroppedFilePath(file: File) {
  const path = (file as DroppedFile).path;

  return typeof path === "string" && path.length > 0 ? path : null;
}

function shellQuotePath(path: string) {
  return `'${path.split("'").join("'\\''")}'`;
}

function trimTerminalUrlText(text: string) {
  let trimmed = text;

  while (trailingUrlPunctuation.test(trimmed)) {
    const next = trimmed.replace(trailingUrlPunctuation, "");

    if (next === trimmed) {
      break;
    }

    trimmed = next;
  }

  return trimmed;
}

function normalizeTerminalUrl(text: string) {
  if (/^https?:\/\//i.test(text)) {
    return text;
  }

  if (/^www\./i.test(text)) {
    return `https://${text}`;
  }

  return `http://${text}`;
}

function getFileUrlPath(text: string) {
  try {
    const url = new URL(text);

    if (url.protocol !== "file:") {
      return null;
    }

    return decodeURIComponent(url.pathname);
  } catch {
    return null;
  }
}

async function getTerminalPath(text: string) {
  const filePath = getFileUrlPath(text);

  if (filePath) {
    return filePath;
  }

  if (text.startsWith("/")) {
    return text;
  }

  if (text === "~") {
    return homeDir();
  }

  if (text.startsWith("~/")) {
    return `${(await homeDir()).replace(/\/$/, "")}/${text.slice(2)}`;
  }

  return null;
}

async function openTerminalLink(text: string) {
  const path = await getTerminalPath(text);

  if (path) {
    return openPath(path);
  }

  return openUrl(normalizeTerminalUrl(text));
}

function clearLocalLinkPreviewTimer() {
  if (localLinkPreviewTimer !== null) {
    window.clearTimeout(localLinkPreviewTimer);
    localLinkPreviewTimer = null;
  }
}

function hideLocalLinkPreview() {
  localLinkPreviewRequestId += 1;
  clearLocalLinkPreviewTimer();
  localLinkPreviewElement?.remove();
  localLinkPreviewElement = null;

  if (localLinkPreviewObjectUrl) {
    URL.revokeObjectURL(localLinkPreviewObjectUrl);
    localLinkPreviewObjectUrl = null;
  }
}

function positionLocalLinkPreview(element: HTMLElement, x: number, y: number) {
  const margin = 12;
  const width = Math.min(320, window.innerWidth - margin * 2);
  element.style.maxWidth = `${width}px`;
  element.style.left = `${Math.min(x + 14, window.innerWidth - width - margin)}px`;
  element.style.top = `${Math.min(y + 18, window.innerHeight - element.offsetHeight - margin)}px`;
}

function renderLocalLinkPreview(preview: LocalLinkPreview, path: string, x: number, y: number) {
  hideLocalLinkPreview();

  const element = document.createElement("div");
  const title = document.createElement("div");
  const subtitle = document.createElement("div");

  element.className = "terminal-link-preview xterm-hover";
  title.className = "terminal-link-preview-title";
  title.textContent = preview.title || path;
  subtitle.className = "terminal-link-preview-subtitle";
  subtitle.textContent = preview.subtitle || path;

  element.append(title, subtitle);

  if (preview.kind === "image" && preview.data && preview.mimeType) {
    const image = document.createElement("img");
    const blob = new Blob([Uint8Array.from(preview.data)], { type: preview.mimeType });
    localLinkPreviewObjectUrl = URL.createObjectURL(blob);
    image.src = localLinkPreviewObjectUrl;
    image.alt = "";
    image.className = "terminal-link-preview-image";
    element.append(image);
  } else if (preview.kind === "text" && preview.lines) {
    const pre = document.createElement("pre");
    pre.className = "terminal-link-preview-text";
    pre.textContent = preview.lines.join("\n") || "(empty file)";
    element.append(pre);
  } else if (preview.kind === "directory" && preview.entries) {
    const list = document.createElement("ul");
    list.className = "terminal-link-preview-list";

    for (const entry of preview.entries) {
      const item = document.createElement("li");
      item.textContent = entry;
      list.append(item);
    }

    if (preview.entries.length === 0) {
      const item = document.createElement("li");
      item.textContent = "(empty directory)";
      list.append(item);
    }

    element.append(list);
  }

  document.body.append(element);
  localLinkPreviewElement = element;
  positionLocalLinkPreview(element, x, y);
}

function showLocalLinkPreview(event: MouseEvent, text: string) {
  const x = event.clientX;
  const y = event.clientY;
  const requestId = localLinkPreviewRequestId + 1;
  localLinkPreviewRequestId = requestId;
  clearLocalLinkPreviewTimer();

  localLinkPreviewTimer = window.setTimeout(() => {
    void (async () => {
      const path = await getTerminalPath(text);

      if (!path || requestId !== localLinkPreviewRequestId) {
        return;
      }

      let preview = localLinkPreviewCache.get(path);

      if (!preview) {
        preview = await invoke<LocalLinkPreview>("get_link_preview", { path }).then((result) => {
          localLinkPreviewCache.set(path, result);
          return result;
        });
      }

      if (!preview) {
        return;
      }

      if (requestId === localLinkPreviewRequestId) {
        renderLocalLinkPreview(preview, path, x, y);
      }
    })().catch(() => undefined);
  }, 250);
}

function createTerminalUrlLinks(terminal: Terminal, bufferLineNumber: number) {
  const line = terminal.buffer.active.getLine(bufferLineNumber - 1);
  const text = line?.translateToString(true);

  if (!text) {
    return undefined;
  }

  const links: ILink[] = [];
  const matcher = new RegExp(terminalLinkPattern);
  let match: RegExpExecArray | null;

  while ((match = matcher.exec(text)) !== null) {
    const rawText = match[2];
    const linkText = trimTerminalUrlText(rawText);

    if (!linkText) {
      continue;
    }

    const startIndex = match.index + match[1].length;
    const endIndex = startIndex + linkText.length;

    links.push({
      range: {
        start: { x: startIndex + 1, y: bufferLineNumber },
        end: { x: endIndex, y: bufferLineNumber }
      },
      text: linkText,
      decorations: {
        pointerCursor: true,
        underline: true
      },
      activate: () => {
        hideLocalLinkPreview();
        void openTerminalLink(linkText).catch((error: unknown) => {
          console.error("Failed to open terminal URL", error);
        });
      },
      hover: (event) => {
        showLocalLinkPreview(event, linkText);
      },
      leave: () => {
        hideLocalLinkPreview();
      }
    });
  }

  return links.length > 0 ? links : undefined;
}

function hasDraggedFiles(dataTransfer: DataTransfer) {
  return Array.from(dataTransfer.types).includes("Files");
}

function createTabDragPreview(tabElement: HTMLElement) {
  const preview = document.createElement("div");
  const tabClone = tabElement.cloneNode(true) as HTMLElement;
  const terminalOutline = document.createElement("div");

  preview.className = "tab-drag-preview";
  preview.style.width = `${Math.max(tabElement.offsetWidth, 260)}px`;
  tabClone.classList.add("tab-drag-preview-tab");
  terminalOutline.className = "tab-drag-terminal-outline";

  preview.append(tabClone, terminalOutline);
  document.body.append(preview);

  return preview;
}

async function stageDroppedFile(file: File) {
  const data = Array.from(new Uint8Array(await file.arrayBuffer()));

  return invoke<string>("stage_dropped_file", {
    fileName: file.name || "dropped-file",
    data
  });
}

function TerminalSurface({
  local,
  active,
  character,
  config,
  onExit,
  onOutput,
  onTerminalReady,
  session
}: TerminalSurfaceProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const terminalRef = useRef<Terminal | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);

  useEffect(() => {
    const container = containerRef.current;

    if (!container) {
      return;
    }

    const terminal = createTerminal(config);
    const fitAddon = new FitAddon();
    const unicode11Addon = new Unicode11Addon();
    terminal.options.theme = character.theme.xterm;

    terminalRef.current = terminal;
    fitAddonRef.current = fitAddon;
    onTerminalReady(session.id, terminal);
    let disposed = false;
    let resizeObserver: ResizeObserver | null = null;
    const cleanupTasks: Array<() => void> = [];

    terminal.loadAddon(unicode11Addon);
    terminal.unicode.activeVersion = "11";
    terminal.loadAddon(fitAddon);
    const linkDisposable = terminal.registerLinkProvider({
      provideLinks(bufferLineNumber, callback) {
        const links = createTerminalUrlLinks(terminal, bufferLineNumber);
        callback(local ? links : links?.filter(link => /^(https?:\/\/|www\.)/i.test(link.text)));
      }
    });
    cleanupTasks.push(() => linkDisposable.dispose());
    terminal.open(container);

    const fitAndResize = () => {
      if (!container.offsetParent) {
        return;
      }

      fitAddon.fit();
      void invoke("resize_session", {
        id: session.id,
        cols: terminal.cols,
        rows: terminal.rows
      }).catch(() => undefined);
    };

    const startSession = async () => {
      const unlistenOutput = await listen<SessionOutput>("session_output", (event) => {
        if (event.payload.id === session.id) {
          terminal.write(Uint8Array.from(event.payload.data));
          onOutput(session.id);
        }
      });
      if (disposed) return unlistenOutput();
      cleanupTasks.push(unlistenOutput);

      const unlistenExit = await listen<SessionExit>("session_exit", (event) => {
        if (event.payload.id === session.id) {
          terminal.writeln("\r\n[Poke] ホストに再接続中…");
          onExit(session.id);
        }
      });
      if (disposed) return unlistenExit();
      cleanupTasks.push(unlistenExit);

      // display:none would make fit() report a tiny PTY to every other tmux client.
      if (!container.offsetParent) {
        const saved = container.style.cssText;
        container.style.cssText = "display:block;visibility:hidden;position:absolute;inset:10px;width:auto;height:auto";
        try { fitAddon.fit(); } finally { container.style.cssText = saved; }
      } else {
        fitAddon.fit();
      }
      await invoke("create_session", {
        id: session.id,
        cols: terminal.cols,
        rows: terminal.rows
      });

      if (disposed) {
        return;
      }

      const inputDisposable = terminal.onData((data) => {
        void invoke("write_to_session", {
          id: session.id,
          data: Array.from(terminalInputEncoder.encode(data))
        }).catch(() => undefined);
      });
      cleanupTasks.push(() => inputDisposable.dispose());

      let wheelRemainder = 0;
      const scrollTerminal = (event: WheelEvent) => {
        if (event.ctrlKey || event.metaKey || Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
        event.preventDefault();
        event.stopPropagation();
        const delta = event.deltaMode === 1 ? event.deltaY * 24 :
          event.deltaMode === 2 ? event.deltaY * terminal.rows * 24 : event.deltaY;
        if (Math.sign(wheelRemainder) !== Math.sign(delta)) wheelRemainder = 0;
        wheelRemainder += delta;
        const steps = Math.min(12, Math.floor(Math.abs(wheelRemainder) / 24));
        if (!steps) return;
        const sequence = wheelRemainder < 0 ? "\x1b[993~" : "\x1b[994~";
        wheelRemainder = Math.sign(wheelRemainder) * (Math.abs(wheelRemainder) % 24);
        void invoke("write_to_session", {
          id: session.id,
          data: Array.from(terminalInputEncoder.encode(sequence.repeat(steps)))
        }).catch(() => undefined);
      };
      container.addEventListener("wheel", scrollTerminal, { capture: true, passive: false });
      cleanupTasks.push(() => container.removeEventListener("wheel", scrollTerminal, true));


      resizeObserver = new ResizeObserver(fitAndResize);
      resizeObserver.observe(container);
      cleanupTasks.push(() => resizeObserver?.disconnect());
      window.addEventListener("resize", fitAndResize);
      cleanupTasks.push(() => window.removeEventListener("resize", fitAndResize));
      fitAndResize();
    };

    void startSession().catch((error: unknown) => {
      console.error("Failed to start terminal session", error);
    });

    return () => {
      disposed = true;
      cleanupTasks.forEach((cleanup) => cleanup());
      void invoke("close_session", { id: session.id }).catch(() => undefined);
      terminal.dispose();
      terminalRef.current = null;
      fitAddonRef.current = null;
      onTerminalReady(session.id, null);
    };
  }, [local, onExit, onOutput, onTerminalReady, session.id]);

  useEffect(() => {
    const terminal = terminalRef.current;
    const fitAddon = fitAddonRef.current;

    if (!terminal || !fitAddon) {
      return;
    }

    terminal.options.fontSize = config.terminal.fontSize;
    if (!containerRef.current?.offsetParent) return;
    requestAnimationFrame(() => {
      if (!containerRef.current?.offsetParent) return;
      fitAddon.fit();
      void invoke("resize_session", {
        id: session.id,
        cols: terminal.cols,
        rows: terminal.rows
      }).catch(() => undefined);
    });
  }, [config.terminal.fontSize, session.id]);

  useEffect(() => {
    const terminal = terminalRef.current;

    if (terminal) {
      terminal.options.theme = character.theme.xterm;
    }
  }, [character.theme.xterm]);

  useEffect(() => {
    if (!active) {
      return;
    }

    const terminal = terminalRef.current;
    const fitAddon = fitAddonRef.current;

    if (!terminal || !fitAddon) {
      return;
    }

    // tmux uses FocusIn to select the latest client even when its PTY size is unchanged.
    const reportFocus = () => {
      if (!document.hasFocus() || !containerRef.current?.offsetParent) return;
      void invoke("write_to_session", {
        id: session.id,
        data: Array.from(terminalInputEncoder.encode("\x1b[I"))
      }).catch(() => undefined);
    };
    const frame = requestAnimationFrame(() => {
      if (!containerRef.current?.offsetParent) return;
      fitAddon.fit();
      terminal.focus();
      void invoke("resize_session", {
        id: session.id,
        cols: terminal.cols,
        rows: terminal.rows
      }).catch(() => undefined);
      reportFocus();
    });
    window.addEventListener("focus", reportFocus);
    const surface = containerRef.current;
    surface?.addEventListener("pointerdown", reportFocus);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("focus", reportFocus);
      surface?.removeEventListener("pointerdown", reportFocus);
    };
  }, [active, session.id]);

  return (
    <div
      ref={containerRef}
      className="terminal-surface"
      data-active={active ? "true" : "false"}
    />
  );
}

function fromHost(state: Workspace, previous: TerminalSession[] = []): TerminalSession[] {
  return tabs(state).map(({id, characterId}) => {
    const old = previous.find(s => s.id === id);
    return old ? { ...old, characterId } : { id, characterId, title: "shell", attention: "not_now", lastOutputAt: null };
  });
}

export function TerminalPane({ initial, local }: { initial: Workspace; local: boolean }) {
  const nextTabIndex = useRef(2);
  const terminalRefs = useRef(new Map<string, Terminal>());
  const dragPreviewRef = useRef<HTMLElement | null>(null);
  const switchOverlayTimerRef = useRef<number | null>(null);
  const [config, setConfig] = useState<AppConfig>(defaultAppConfig);
  const [characters, setCharacters] = useState<Character[]>(defaultCharacters);
  const [sessions, setSessions] = useState<TerminalSession[]>(() => fromHost(initial));
  const [tabOrder, setTabOrder] = useState(initial.order);
  const [activeSessionId, setActiveSessionId] = useState(initial.order[0]);
  const [pickerSessionId, setPickerSessionId] = useState<string | null>(null);
  const [closeConfirmSessionId, setCloseConfirmSessionId] = useState<string | null>(null);
  const [draggingSessionId, setDraggingSessionId] = useState<string | null>(null);
  const [switchOverlay, setSwitchOverlay] = useState<SwitchOverlay | null>(null);
  const sessionsById = useMemo(
    () => new Map(sessions.map((session) => [session.id, session])),
    [sessions]
  );
  const activeSession =
    sessions.find((session) => session.id === activeSessionId) ?? sessions[0];
  const activeCharacter = getCharacter(activeSession.characterId, characters);
  const canCreateSession = sessions.length < slots.length &&
    characters.some(c => !sessions.some(s => s.characterId === c.id));
  const [sync] = useState(() => new Sync(initial, state => {
    setPickerSessionId(null);
    setCloseConfirmSessionId(null);
    setDraggingSessionId(null);
    setSessions(previous => fromHost(state, previous));
    setTabOrder(state.order);
    setActiveSessionId(id => state.order.includes(id) ? id : state.order[0]);
  }, message => { document.title = message ? "Poke · " + message : "Poke"; }));

  useEffect(() => {
    sync.changed(tabOrder.map(id => ({ id, characterId: sessionsById.get(id)!.characterId })));
  }, [sync, sessionsById, tabOrder]);

  useEffect(() => {
    sync.stopped = false;
    const timer = window.setInterval(() => void sync.poll(), 2000);
    return () => { sync.stopped = true; window.clearInterval(timer); };
  }, [sync]);

  const removeDragPreview = useCallback(() => {
    dragPreviewRef.current?.remove();
    dragPreviewRef.current = null;
  }, []);

  const clearSwitchOverlayTimer = useCallback(() => {
    if (switchOverlayTimerRef.current === null) {
      return;
    }

    window.clearTimeout(switchOverlayTimerRef.current);
    switchOverlayTimerRef.current = null;
  }, []);

  const handleTabDragStart = useCallback(
    (event: React.DragEvent<HTMLElement>, sessionId: string) => {
      const tabElement = event.currentTarget.closest(".tab-item");

      setPickerSessionId(null);
      setDraggingSessionId(sessionId);
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", sessionId);

      if (tabElement instanceof HTMLElement) {
        removeDragPreview();
        const preview = createTabDragPreview(tabElement);
        dragPreviewRef.current = preview;
        event.dataTransfer.setDragImage(preview, preview.offsetWidth / 2, 24);
      }
    },
    [removeDragPreview]
  );

  const handleTabDragEnd = useCallback(() => {
    setDraggingSessionId(null);
    removeDragPreview();
  }, [removeDragPreview]);

  const showSwitchOverlay = useCallback(
    (character: Character) => {
      clearSwitchOverlayTimer();
      setSwitchOverlay({
        id: Date.now(),
        character
      });
      switchOverlayTimerRef.current = window.setTimeout(() => {
        setSwitchOverlay(null);
        switchOverlayTimerRef.current = null;
      }, 520);
    },
    [clearSwitchOverlayTimer]
  );

  const handleTerminalReady = useCallback((sessionId: string, terminal: Terminal | null) => {
    if (terminal) {
      terminalRefs.current.set(sessionId, terminal);
    } else {
      terminalRefs.current.delete(sessionId);
    }
  }, []);

  useEffect(() => {
    void invoke<AppConfig>("get_app_config")
      .then(setConfig)
      .catch((error: unknown) => {
        console.error("Failed to load app config", error);
      });
  }, []);

  useEffect(() => {
    void invoke<ExternalCharacterDefinitions>("get_character_definitions")
      .then((definitions) => {
        setCharacters(withExternalCharacterDefinitions(defaultCharacters, definitions).filter(c => defaultCharacters.some(b => b.id === c.id)));
      })
      .catch((error: unknown) => {
        console.error("Failed to load character definitions", error);
      });
  }, []);

  useEffect(() => removeDragPreview, [removeDragPreview]);

  useEffect(
    () => () => {
      clearSwitchOverlayTimer();
    },
    [clearSwitchOverlayTimer]
  );

  const updateTerminalFontSize = useCallback((fontSize: number) => {
    const nextFontSize = Math.max(minTerminalFontSize, Math.min(maxTerminalFontSize, fontSize));

    setConfig((currentConfig) => ({
      ...currentConfig,
      terminal: {
        ...currentConfig.terminal,
        fontSize: nextFontSize
      }
    }));

    void invoke<AppConfig>("update_terminal_font_size", { fontSize: nextFontSize })
      .then(setConfig)
      .catch((error: unknown) => {
        console.error("Failed to save terminal font size", error);
      });
  }, []);

  const copyActiveTerminalSelection = useCallback(() => {
    const terminal = terminalRefs.current.get(activeSessionId);

    if (!terminal?.hasSelection()) {
      return false;
    }

    const selection = terminal.getSelection();

    if (!selection) {
      return false;
    }

    void navigator.clipboard.writeText(selection).catch((error: unknown) => {
      console.error("Failed to copy terminal selection", error);
    });
    return true;
  }, [activeSessionId]);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (!event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }

      if (event.key.toLowerCase() === "c" && copyActiveTerminalSelection()) {
        event.preventDefault();
        return;
      }

      if (event.key === "+" || event.key === "=" || event.code === "Semicolon") {
        event.preventDefault();
        updateTerminalFontSize(config.terminal.fontSize + 1);
      }

      if (event.key === "-") {
        event.preventDefault();
        updateTerminalFontSize(config.terminal.fontSize - 1);
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [config.terminal.fontSize, copyActiveTerminalSelection, updateTerminalFontSize]);

  useEffect(() => {
    applyPokeUiTheme(activeCharacter.theme.ui);
  }, [activeCharacter.theme.ui]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      const now = Date.now();

      setSessions((currentSessions) => {
        let changed = false;
        const nextSessions: TerminalSession[] = currentSessions.map((session) => {
          if (
            session.id === activeSessionId ||
            session.lastOutputAt === null ||
            now - session.lastOutputAt < quietThresholdMs ||
            session.attention === "needs_you"
          ) {
            return session;
          }

          changed = true;
          return {
            ...session,
            attention: "needs_you"
          };
        });

        return changed ? nextSessions : currentSessions;
      });
    }, 1000);

    return () => window.clearInterval(timer);
  }, [activeSessionId]);

  const activateSession = useCallback(
    (sessionId: string) => {
      if (sessionId === activeSessionId) {
        setPickerSessionId(null);
        const currentSession = sessionsById.get(sessionId);

        if (currentSession) {
          showSwitchOverlay(getCharacter(currentSession.characterId, characters));
        }

        return;
      }

      const nextSession = sessionsById.get(sessionId);

      setPickerSessionId(null);
      setActiveSessionId(sessionId);

      if (nextSession) {
        showSwitchOverlay(getCharacter(nextSession.characterId, characters));
      }

      setSessions((currentSessions) =>
        currentSessions.map((session) =>
          session.id === sessionId
            ? {
                ...session,
                attention: "not_now"
              }
            : session
        )
      );
    },
    [activeSessionId, characters, sessionsById, showSwitchOverlay]
  );

  const handleSessionOutput = useCallback((sessionId: string) => {
    const now = Date.now();

    setSessions((currentSessions) =>
      currentSessions.map((session) =>
        session.id === sessionId
          ? {
              ...session,
              attention: "not_now",
              lastOutputAt: now
            }
          : session
      )
    );
  }, []);

  const handleSessionExit = useCallback((sessionId: string) => {
    setSessions((currentSessions) =>
      currentSessions.map((session) =>
        session.id === sessionId
          ? {
              ...session,
              attention: "needs_you"
            }
          : session
      )
    );
  }, []);

  const createSession = () => {
    if (!canCreateSession) {
      return;
    }

    const index = nextTabIndex.current;
    nextTabIndex.current += 1;
    const session: TerminalSession = {
      id: slots.find(id => !sessionsById.has(id))!,
      title: `shell ${index}`,
      attention: "not_now",
      characterId: getNextCharacterId(sessions, characters),
      lastOutputAt: null
    };

    setSessions([...sessions, session]);
    setTabOrder((currentOrder) => [...currentOrder, session.id]);
    setPickerSessionId(null);
    setActiveSessionId(session.id);
  };

  const closeSession = (sessionId: string) => {
    setPickerSessionId(null);
    setCloseConfirmSessionId(null);
    removeDragPreview();

    sync.close(sessionId);
  };

  const requestCloseSession = (sessionId: string) => {
    setPickerSessionId(null);
    setCloseConfirmSessionId(sessionId);
  };

  const replaceCharacter = useCallback((sessionId: string, characterId: CharacterId) => {
    setSessions((currentSessions) =>
      currentSessions.map((session) =>
        session.id === sessionId
          ? {
              ...session,
              characterId
            }
          : session
      )
    );
    setPickerSessionId(null);
  }, []);

  const moveTab = useCallback((sessionId: string, targetSessionId: string) => {
    if (sessionId === targetSessionId) {
      return;
    }

    setTabOrder((currentOrder) => {
      const fromIndex = currentOrder.indexOf(sessionId);
      const toIndex = currentOrder.indexOf(targetSessionId);

      if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) {
        return currentOrder;
      }

      const nextOrder = [...currentOrder];
      const [movedSessionId] = nextOrder.splice(fromIndex, 1);
      nextOrder.splice(toIndex, 0, movedSessionId);
      return nextOrder;
    });
  }, []);

  const pasteDroppedFiles = useCallback(
    async (files: File[]) => {
      const terminal = terminalRefs.current.get(activeSessionId);

      if (!terminal || files.length === 0) {
        return;
      }

      try {
        const paths = await Promise.all(
          files.map(async (file) => getDroppedFilePath(file) ?? stageDroppedFile(file))
        );
        const pasteText = `${paths.map(shellQuotePath).join(" ")} `;

        terminal.focus();
        terminal.paste(pasteText);
      } catch (error: unknown) {
        console.error("Failed to paste dropped file paths", error);
      }
    },
    [activeSessionId]
  );

  const handleWorkspaceDragOver = useCallback((event: React.DragEvent<HTMLElement>) => {
    if (!hasDraggedFiles(event.dataTransfer)) {
      return;
    }

    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  }, []);

  const handleWorkspaceDrop = useCallback(
    (event: React.DragEvent<HTMLElement>) => {
      if (!hasDraggedFiles(event.dataTransfer)) {
        return;
      }

      event.preventDefault();
      event.stopPropagation();
      if (local) void pasteDroppedFiles(Array.from(event.dataTransfer.files));
    },
    [local, pasteDroppedFiles]
  );

  const pickerSession = sessions.find((session) => session.id === pickerSessionId) ?? null;
  const closeConfirmSession =
    sessions.find((session) => session.id === closeConfirmSessionId) ?? null;

  return (
    <section
      className="terminal-workspace"
      aria-label="Terminal sessions"
      onDragOver={handleWorkspaceDragOver}
      onDrop={handleWorkspaceDrop}
    >
      <div className="tab-bar" role="tablist" aria-label="Terminal tabs">
        {tabOrder.map((sessionId) => {
          const session = sessionsById.get(sessionId);

          if (!session) {
            return null;
          }

          const character = getCharacter(session.characterId, characters);
          const isActive = session.id === activeSessionId;
          const tabTheme = character.theme.ui;

          return (
            <div
              key={session.id}
              className="tab-item"
              data-active={isActive ? "true" : "false"}
              data-dragging={draggingSessionId === session.id ? "true" : "false"}
              onDragOver={(event) => {
                if (!draggingSessionId) {
                  return;
                }

                event.preventDefault();
                event.dataTransfer.dropEffect = "move";
                moveTab(draggingSessionId, session.id);
              }}
              onDrop={(event) => {
                const droppedSessionId = draggingSessionId;

                event.preventDefault();
                setDraggingSessionId(null);
                removeDragPreview();

                if (droppedSessionId) {
                  activateSession(droppedSessionId);
                }
              }}
              style={
                {
                  "--tab-bg": tabTheme.tabBackground,
                  "--tab-active-bg": tabTheme.activeTabBackground,
                  "--tab-active-border": tabTheme.activeTabBorder,
                  "--tab-hover-bg": tabTheme.tabHoverBackground,
                  "--tab-text": tabTheme.tabText,
                  "--tab-muted-text": tabTheme.mutedText
                } as React.CSSProperties
              }
            >
              <button
                type="button"
                className="tab-character-button"
                aria-label={isActive ? `Change ${character.name}` : `Select ${character.name}`}
                draggable
                onDragStart={(event) => handleTabDragStart(event, session.id)}
                onDragEnd={handleTabDragEnd}
                onClick={() => {
                  if (isActive) {
                    showSwitchOverlay(character);
                    setPickerSessionId(session.id);
                  } else {
                    activateSession(session.id);
                  }
                }}
              >
                <CharacterIcon character={character} state={session.attention} />
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={isActive}
                className="tab-button"
                draggable
                onDragStart={(event) => handleTabDragStart(event, session.id)}
                onDragEnd={handleTabDragEnd}
                onClick={() => activateSession(session.id)}
              >
                <span className="tab-name">{character.name}</span>
              </button>
              <button
                type="button"
                className="tab-close"
                aria-label={`Close ${character.name}`}
                onClick={() => requestCloseSession(session.id)}
              >
                x
              </button>
            </div>
          );
        })}
        {canCreateSession ? (
          <button type="button" className="new-tab-button" aria-label="New tab" onClick={createSession}>
            +
          </button>
        ) : null}
      </div>

      <div className="terminal-pane">
        {pickerSession ? (
          <CharacterPicker
            session={pickerSession}
            sessions={sessions}
            characters={characters}
            onClose={() => setPickerSessionId(null)}
            onSelect={(characterId) => replaceCharacter(pickerSession.id, characterId)}
          />
        ) : null}
        {closeConfirmSession ? (
          <CloseSessionConfirm
            character={getCharacter(closeConfirmSession.characterId, characters)}
            session={closeConfirmSession}
            onCancel={() => setCloseConfirmSessionId(null)}
            onConfirm={() => closeSession(closeConfirmSession.id)}
          />
        ) : null}
        {switchOverlay ? (
          <div key={switchOverlay.id} className="tab-switch-overlay" aria-hidden="true">
            <CharacterStillIcon character={switchOverlay.character} />
          </div>
        ) : null}
        {sessions.map((session) => (
          <TerminalSurface
            local={local}
            key={session.id}
            active={session.id === activeSessionId}
            character={getCharacter(session.characterId, characters)}
            config={config}
            onExit={handleSessionExit}
            onOutput={handleSessionOutput}
            onTerminalReady={handleTerminalReady}
            session={session}
          />
        ))}
      </div>
    </section>
  );
}

function CloseSessionConfirm({
  character,
  onCancel,
  onConfirm,
  session
}: {
  character: Character;
  onCancel: () => void;
  onConfirm: () => void;
  session: TerminalSession;
}) {
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        onCancel();
      }

      if (event.key === "Enter") {
        event.preventDefault();
        onConfirm();
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onCancel, onConfirm]);

  return (
    <div className="picker-layer" aria-modal="true" role="dialog" aria-label="Close session" onMouseDown={onCancel}>
      <div className="character-picker close-confirm" onMouseDown={(event) => event.stopPropagation()}>
        <div className="picker-header">
          <div className="picker-title">CLOSE SESSION</div>
          <button type="button" className="picker-close" aria-label="Cancel close session" onClick={onCancel}>
            x
          </button>
        </div>
        <div className="close-confirm-body">
          <CharacterIcon character={character} state={session.attention} />
          <div className="close-confirm-copy">
            <div className="close-confirm-name">{character.name}</div>
            <div className="close-confirm-message">全端末でこのタブを閉じ、シェルと実行中の処理を終了しますか？</div>
          </div>
        </div>
        <div className="close-confirm-actions">
          <button
            type="button"
            className="close-confirm-action close-confirm-cancel picker-highlighted"
            onClick={onCancel}
          >
            CANCEL
          </button>
          <button type="button" className="close-confirm-action close-confirm-danger" onClick={onConfirm}>
            CLOSE
          </button>
        </div>
      </div>
    </div>
  );
}

function CharacterIcon({ character, state }: { character: Character; state: AttentionState }) {
  const src = state === "needs_you" ? character.images.needsYou : character.images.idle;

  return (
    <span
      className={`character-icon sprite-icon sprite-${state}`}
      style={
        {
          "--sprite-url": `url(${src})`
        } as React.CSSProperties
      }
      aria-hidden="true"
    />
  );
}

function CharacterStillIcon({ character }: { character: Character }) {
  return <img className="character-still-icon" src={character.images.icon} alt="" draggable="false" />;
}

function CharacterPicker({
  characters,
  onClose,
  onSelect,
  session,
  sessions
}: {
  characters: Character[];
  onClose: () => void;
  onSelect: (characterId: CharacterId) => void;
  session: TerminalSession;
  sessions: TerminalSession[];
}) {
  const [highlightedIndex, setHighlightedIndex] = useState(
    Math.max(0, characters.findIndex((character) => character.id === session.characterId))
  );

  const usedByAnotherSession = useMemo(
    () =>
      new Set(
        sessions
          .filter((candidateSession) => candidateSession.id !== session.id)
          .map((candidateSession) => candidateSession.characterId)
      ),
    [session.id, sessions]
  );

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }

      if (event.key === "ArrowDown") {
        event.preventDefault();
        setHighlightedIndex((index) => (index + 1) % characters.length);
      }

      if (event.key === "ArrowUp") {
        event.preventDefault();
        setHighlightedIndex((index) => (index - 1 + characters.length) % characters.length);
      }

      if (event.key === "Enter") {
        event.preventDefault();
        const character = characters[highlightedIndex];
        if (!usedByAnotherSession.has(character.id)) {
          onSelect(character.id);
        }
      }

      if (/^[1-9]$/.test(event.key)) {
        event.preventDefault();
        const character = characters[Number(event.key) - 1];
        if (character && !usedByAnotherSession.has(character.id)) {
          onSelect(character.id);
        }
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [characters, highlightedIndex, onClose, onSelect, usedByAnotherSession]);

  return (
    <div className="picker-layer" aria-modal="true" role="dialog" aria-label="Change character" onMouseDown={onClose}>
      <div className="character-picker" onMouseDown={(event) => event.stopPropagation()}>
        <div className="picker-header">
          <div className="picker-title">CHANGE CHARACTER</div>
          <button type="button" className="picker-close" aria-label="Close character picker" onClick={onClose}>
            x
          </button>
        </div>
        <div className="picker-list">
          {characters.map((character, index) => {
            const current = character.id === session.characterId;
            const disabled = usedByAnotherSession.has(character.id);
            const highlighted = index === highlightedIndex;

            return (
              <button
                className={`picker-row ${highlighted ? "picker-highlighted" : ""} ${
                  disabled ? "picker-disabled" : ""
                }`}
                key={character.id}
                type="button"
                disabled={disabled}
                onMouseEnter={() => setHighlightedIndex(index)}
                onClick={() => onSelect(character.id)}
              >
                <span className="picker-cursor">{current ? ">" : highlighted ? "." : " "}</span>
                <span className="picker-number">{index + 1}</span>
                <CharacterIcon character={character} state={session.attention} />
                <span className="picker-name">{character.name}</span>
                <span className="picker-unavailable">{disabled ? "USED" : ""}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
