import type { PluginTheme } from "@getpaseo/plugin";
import { fontSizes } from "../../kit/client/font-sizes";
import type { SyntaxPalette } from "../../kit/client/syntax-colors";
import { hashText } from "../../kit/shared/hash";
import { toHoverMarkdown, toLocations } from "../../shared/lsp";
import type { LspMethod, MonacoAsset } from "../../shared/protocol";
import { type CodeMetrics, codeMetrics } from "../diff-styles";
import { type LineChanges, type ReviewLine, changesInModel } from "../line-changes";
import { codeLinesNode, createDetachedNode, injectMonaco, jumpMarginNode, setSmallTextSize } from "../web";
import {
  type CodeEditor,
  type DiffEditor,
  type DiffProvider,
  type DocumentDiff,
  type EditorContainer,
  type IDisposable,
  type LineRange,
  type LineRangeMapping,
  type Monaco,
  type MonacoHover,
  type MonacoLocation,
  type MonacoModel,
  type MonacoPosition,
  type MonacoRange,
  type MonacoUri,
  type RangeMapping,
  MESSAGE_CONTROLLER,
  REFERENCES_CONTROLLER,
} from "./api";
import { lineRange, toLspPosition, toMonacoRange } from "./convert";
import type { SyntaxRegion } from "./syntax-regions";
import { THEME_NAME, monacoTheme } from "./theme";

export interface CodeSource {
  readonly root: string;
  readonly tree: string;
  readonly base: string;
}

export interface ReviewBridge {
  asset(asset: MonacoAsset): Promise<string>;
  file(input: { root: string; tree: string | null; path: string }): Promise<string>;
  /** Null when no language server handles the file. */
  lsp(input: {
    projectId: string;
    root: string;
    tree: string | null;
    path: string;
    method: LspMethod;
    params: Record<string, unknown>;
  }): Promise<unknown>;
}

interface ModelOwner {
  readonly root: string;
  readonly tree: string | null;
  readonly path: string;
  /** Per model line, its line in the tree's file; null when they are the same lines. */
  readonly treeLines: readonly (number | null)[] | null;
}

interface SharedModel {
  readonly model: MonacoModel;
  users: number;
}

const MAX_REFERENCE_MODELS = 40;
const MAX_EAGER_TOKENIZED_LINES = 1000;
const ORIGINAL_SCHEME = "review-original";
const WARM_UP_TIMEOUT_MS = 10_000;
const PEEK_SCROLLBAR = { scrollbar: { vertical: "auto", handleMouseWheel: true } } as const;
const DEFINITIONS_TITLE = "Definitions";
const ON_UNCHANGED_LINE = "reviewAssistOnUnchangedLine";
const UNCHANGED_MESSAGE = "This line isn't changed in this review.";
const JUMP_LABEL = "Go to this line in the review";
const JUMP_GLYPH = "review-jump-glyph";
const JUMP_GLYPH_CLASS = `codicon codicon-link-external ${JUMP_GLYPH}`;

class ReviewMonaco {
  private loading: Promise<Monaco> | null = null;
  private ready = false;
  private bridge: ReviewBridge | null = null;
  private onBridge: ((bridge: ReviewBridge) => void) | null = null;
  private readonly bridged = new Promise<ReviewBridge>((resolve) => {
    this.onBridge = resolve;
  });
  private readonly owners = new Map<string, ModelOwner>();
  private readonly modified = new Map<string, SharedModel>();
  private readonly targets = new Map<string, MonacoModel>();
  private readonly regions = new WeakMap<MonacoModel, readonly SyntaxRegion[]>();
  private readonly registrations: IDisposable[] = [];
  private readonly featureRoots = new Map<string, { projectId: string; holders: number }>();
  private themeKey = "";
  private metrics: CodeMetrics = { fontSize: 0, lineHeight: 0 };
  private originals = 0;
  private lastDefinitions: MonacoLocation[] = [];
  private readonly changes = new Map<string, ReadonlyMap<string, LineChanges>>();
  private readonly peekMarkers = new Set<() => void>();
  private readonly jumpHandlers = new Map<string, ((target: ReviewLine) => void)[]>();
  /** By peek editor, a jump to the review from its cursor's line. */
  private readonly peekJumps = new WeakMap<CodeEditor, () => void>();

  connect(bridge: ReviewBridge): void {
    this.bridge = bridge;
    this.onBridge?.(bridge);
  }

  get loaded(): boolean {
    return this.ready;
  }

  load(): Promise<Monaco> {
    this.loading ??= this.bridged
      .then((bridge) => injectMonaco((asset) => bridge.asset(asset)))
      .then(
        async (monaco) => {
          this.install(monaco);
          await this.replaceDiffs(monaco).catch((error: unknown) => {
            console.warn("[review-assist] Monaco keeps its own diffs: syntax-aware diffs could not be installed", error);
          });
          this.ready = true;
          return monaco;
        },
        (error: unknown) => {
          console.warn("[review-assist] Monaco did not load; showing the built-in renderer", error);
          throw error;
        },
      );
    return this.loading;
  }

  /** Hover, definitions and references for files in `root` until the returned function is called. */
  enableLanguageFeatures(projectId: string, root: string): () => void {
    const holders = (this.featureRoots.get(root)?.holders ?? 0) + 1;
    this.featureRoots.set(root, { projectId, holders });
    return () => {
      const held = this.featureRoots.get(root);
      if (held == null) return;
      if (held.holders > 1) this.featureRoots.set(root, { ...held, holders: held.holders - 1 });
      else this.featureRoots.delete(root);
    };
  }

  /** Peeks into files in `root` mark these changes until the returned function is called. */
  showChanges(root: string, changes: ReadonlyMap<string, LineChanges>): () => void {
    this.changes.set(root, changes);
    for (const mark of this.peekMarkers) mark();
    return () => {
      if (this.changes.get(root) === changes) this.changes.delete(root);
    };
  }

  /** Peeks into files in `root` go to their changed lines in the review through `jump`, the latest view's. */
  handleJumps(root: string, jump: (target: ReviewLine) => void): () => void {
    const handlers = [...(this.jumpHandlers.get(root) ?? []), jump];
    this.jumpHandlers.set(root, handlers);
    return () => {
      const rest = (this.jumpHandlers.get(root) ?? []).filter((handler) => handler !== jump);
      if (rest.length > 0) this.jumpHandlers.set(root, rest);
      else this.jumpHandlers.delete(root);
    };
  }

  applyTheme(monaco: Monaco, theme: PluginTheme, palette: SyntaxPalette): void {
    setSmallTextSize(fontSizes(theme).sm);
    const metrics = codeMetrics(theme);
    if (metrics.fontSize !== this.metrics.fontSize || metrics.lineHeight !== this.metrics.lineHeight) {
      this.metrics = metrics;
      for (const mark of this.peekMarkers) mark();
    }
    const key = JSON.stringify([theme.colors, palette]);
    if (key === this.themeKey) return;
    this.themeKey = key;
    monaco.editor.defineTheme(THEME_NAME, monacoTheme(theme, palette));
    monaco.editor.setTheme(THEME_NAME);
  }

  createDiffEditor(monaco: Monaco, container: EditorContainer, options: Readonly<Record<string, unknown>>): DiffEditor {
    const diff = monaco.editor.createDiffEditor(container, options);
    // Re-aims Monaco's global hover-delegate factory, which the diff editor left on its own instantiation
    // service: once that is disposed, lazy widgets in every other editor throw "InstantiationService has been disposed".
    monaco.editor.create(createDetachedNode(), {}).dispose();
    const original = diff.getOriginalEditor();
    original.onDidChangeConfiguration(() => {
      const options = original.getRawOptions();
      // Monaco turns this off for the inline view and keeps it off back side by side (glyph margin on),
      // leaving the old side unwrapped.
      if (options.glyphMargin === true && options.wordWrapOverride2 === "off") original.updateOptions({ wordWrapOverride2: "inherit" });
    });
    return diff;
  }

  /**
   * Shared by every editor showing the same text of this file; pair each call with
   * `releaseModified`. `treeLines` maps each line to the tree's file, null when `text` has its lines.
   */
  acquireModified(
    monaco: Monaco,
    source: CodeSource,
    path: string,
    text: string,
    treeLines: readonly (number | null)[] | null,
  ): MonacoModel {
    // Keyed by content, so a panel refresh that leaves the file alone keeps its model.
    const uri = contentUri(monaco, `${source.root}/${path}`, text);
    const key = uri.toString();
    let shared = this.modified.get(key);
    if (shared == null) {
      this.targets.delete(key);
      shared = { model: monaco.editor.getModel(uri) ?? createModel(monaco, text, uri), users: 0 };
      this.modified.set(key, shared);
      this.owners.set(key, { root: source.root, tree: source.tree, path, treeLines });
    }
    shared.users++;
    return shared.model;
  }

  releaseModified(model: MonacoModel): void {
    const key = model.uri.toString();
    const shared = this.modified.get(key);
    if (shared == null || --shared.users > 0) return;
    this.modified.delete(key);
    this.owners.delete(key);
    model.dispose();
  }

  /** The caller owns and disposes it. */
  originalModel(monaco: Monaco, path: string, text: string): MonacoModel {
    const uri = monaco.Uri.from({ scheme: ORIGINAL_SCHEME, path: `/${this.originals++}/${path}` });
    return createModel(monaco, text, uri);
  }

  /** Diff editors showing `original` show these regions instead of Monaco's own diff. Set before `setModel`. */
  showRegions(original: MonacoModel, regions: readonly SyntaxRegion[]): void {
    this.regions.set(original, regions);
  }

  dispose(): void {
    for (const registration of this.registrations.splice(0)) registration.dispose();
    this.loading = null;
    this.ready = false;
  }

  private install(monaco: Monaco): void {
    this.registrations.push(
      monaco.languages.registerDefinitionProvider("*", {
        provideDefinition: (model, position) => this.definition(monaco, model, position),
      }),
      monaco.languages.registerReferenceProvider("*", {
        provideReferences: (model, position) => this.references(monaco, model, position),
      }),
      monaco.languages.registerHoverProvider("*", {
        provideHover: (model, position) => this.hover(model, position),
      }),
      monaco.editor.onDidCreateEditor((editor) => {
        if (editor.getParentEditor == null) return;
        // Else a peek inherits its parent's hidden, wheel-less scrollbar. Microtask: this fires from the base
        // constructor, before the embedded editor's own options exist.
        queueMicrotask(() => {
          editor.updateOptions(PEEK_SCROLLBAR);
          this.markChanges(monaco, editor);
        });
      }),
      monaco.editor.addEditorAction({
        id: "review-assist.goToLineInReview",
        label: "Go to Line in Review",
        contextMenuGroupId: "navigation",
        contextMenuOrder: 0,
        precondition: `inReferenceSearchEditor && !${ON_UNCHANGED_LINE}`,
        run: (editor) => this.peekJumps.get(editor)?.(),
      }),
      // Standalone Monaco opens no other file from a peek's editor.
      monaco.editor.registerEditorOpener({
        openCodeEditor: (source, resource, selection) =>
          source.getParentEditor == null
            ? Promise.resolve(this.goToInReview(source, resource, selection))
            : this.repeek(source, resource, selection),
      }),
    );
  }

  private markChanges(monaco: Monaco, editor: CodeEditor): void {
    const { GUTTER_VIEW_ZONE, CONTENT_VIEW_ZONE } = monaco.editor.MouseTargetType;
    const added = editor.createDecorationsCollection();
    const glyph = editor.createDecorationsCollection();
    let glyphLine: number | undefined;
    const showGlyph = (line: number | undefined): void => {
      if (line === glyphLine) return;
      glyphLine = line;
      glyph.set(
        line == null
          ? []
          : [{ range: lineRange(line), options: { glyphMarginClassName: JUMP_GLYPH_CLASS, glyphMarginHoverMessage: { value: JUMP_LABEL } } }],
      );
    };
    // Internal: without it the menu item shows on every line, and says so on an unchanged one.
    const onUnchangedLine = editor._contextKeyService?.createKey?.(ON_UNCHANGED_LINE, false);
    const markCursorLine = (): void => onUnchangedLine?.set(!jumps.has(editor.getPosition()?.lineNumber ?? 0));
    let zones: string[] = [];
    let jumps = new Map<number, () => void>();
    const jumpAt = (line: number | undefined): (() => void) | undefined => (line == null ? undefined : jumps.get(line));
    const mark = (): void => {
      const changes = this.changesIn(editor.getModel());
      const jump =
        (target: Omit<ReviewLine, "path">): (() => void) =>
        (): void => {
          if (changes != null) this.jumpHandlers.get(changes.root)?.slice(-1)[0]?.({ ...target, path: changes.path });
        };
      jumps = new Map(changes?.added.map(({ modelLine, line }) => [modelLine, jump({ side: "new", line })]));
      showGlyph(undefined);
      markCursorLine();
      added.set(
        [...jumps.keys()].map((line) => ({
          range: lineRange(line),
          options: { isWholeLine: true, className: "line-insert", marginClassName: "gutter-insert" },
        })),
      );
      editor.changeViewZones((accessor) => {
        for (const id of zones) accessor.removeZone(id);
        zones = (changes?.removed ?? []).map(({ afterLine, oldStart, lines }) =>
          accessor.addZone({
            afterLineNumber: afterLine,
            heightInPx: lines.length * this.metrics.lineHeight,
            domNode: codeLinesNode(lines, "line-delete", this.metrics),
            marginDomNode: jumpMarginNode(JUMP_LABEL, this.metrics.lineHeight, jump({ side: "old", line: oldStart })),
          }),
        );
      });
    };
    editor.onMouseMove(({ target }) => {
      const inZone = target.type === GUTTER_VIEW_ZONE || target.type === CONTENT_VIEW_ZONE;
      const line = inZone ? undefined : target.position?.lineNumber;
      showGlyph(line != null && jumps.has(line) ? line : undefined);
    });
    editor.onMouseLeave(() => showGlyph(undefined));
    editor.onMouseDown(({ target }) => {
      if (target.element?.classList.contains(JUMP_GLYPH) === true) jumpAt(target.position?.lineNumber)?.();
    });
    editor.onDidChangeCursorPosition(markCursorLine);
    this.peekJumps.set(editor, () => {
      const position = editor.getPosition();
      const jump = jumpAt(position?.lineNumber);
      if (jump != null) jump();
      else if (position != null) editor.getContribution(MESSAGE_CONTROLLER)?.showMessage(UNCHANGED_MESSAGE, position);
    });
    editor.onDidChangeModel(mark);
    this.peekMarkers.add(mark);
    editor.onDidDispose(() => this.peekMarkers.delete(mark));
    mark();
  }

  /** The review's changes to the file `model` holds, in its lines; null outside the review. */
  private changesIn(model: MonacoModel | null): (ReturnType<typeof changesInModel> & { root: string; path: string }) | null {
    const owner = model == null ? undefined : this.owners.get(model.uri.toString());
    if (owner == null) return null;
    const path = pathInRoot(owner);
    const changes = this.changes.get(owner.root)?.get(path);
    return changes == null ? null : { ...changesInModel(changes, owner.treeLines), root: owner.root, path };
  }

  /** A peek's go-to, from `source`'s peek, into another model of a file in the review. */
  private goToInReview(source: CodeEditor, resource: MonacoUri, selection: MonacoRange | MonacoPosition | undefined): boolean {
    // Monaco goes there itself, revealing the line if folded away.
    if (source.getModel()?.uri.toString() === resource.toString()) return false;
    const owner = this.owners.get(resource.toString());
    const modelLine = selection == null ? null : "startLineNumber" in selection ? selection.startLineNumber : selection.lineNumber;
    if (owner == null || modelLine == null) return false;
    const line = owner.treeLines == null ? modelLine : owner.treeLines[modelLine - 1];
    const path = pathInRoot(owner);
    const jump = this.jumpHandlers.get(owner.root)?.slice(-1)[0];
    if (line == null || jump == null || this.changes.get(owner.root)?.has(path) !== true) return false;
    // Else Monaco shows the peek again, at the target's line in the editor the peek was in.
    source.getContribution(REFERENCES_CONTROLLER)?.closeWidget();
    jump({ path, side: "new", line });
    return true;
  }

  private async repeek(
    source: CodeEditor,
    resource: MonacoUri,
    selection: MonacoRange | MonacoPosition | undefined,
  ): Promise<boolean> {
    if (source.getModel()?.uri.toString() === resource.toString()) return false;
    const controller = source.getParentEditor?.().getContribution(REFERENCES_CONTROLLER);
    const widget = controller?._widget;
    const current = controller?._model;
    if (controller == null || widget == null || current == null || selection == null || !("startLineNumber" in selection)) {
      return false;
    }
    const followed = this.lastDefinitions.some(
      ({ uri, range }) =>
        uri.toString() === resource.toString() &&
        range.startLineNumber === selection.startLineNumber &&
        range.startColumn === selection.startColumn,
    );
    const links = followed ? [...this.lastDefinitions] : [{ uri: resource, range: selection }];
    const model = new current.constructor(links, DEFINITIONS_TITLE);
    controller._model = model;
    await widget.setModel(model);
    current.dispose();
    if (controller._widget !== widget || controller._model !== model) return true;
    widget.setMetaTitle(`${model.title} (${model.references.length})`);
    await widget.setSelection(model.references[0]);
    return true;
  }

  /** Monaco's API takes no diff, so a throwaway diff hands over the provider class to wrap and the classes a diff is built from. */
  private async replaceDiffs(monaco: Monaco): Promise<void> {
    const diff = this.createDiffEditor(monaco, createDetachedNode(), {});
    const original = this.originalModel(monaco, "warm-up", "a");
    const modified = this.originalModel(monaco, "warm-up", "b");
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const updated = new Promise<void>((resolve, reject) => {
        const listener = diff.onDidUpdateDiff(() => {
          listener.dispose();
          resolve();
        });
        timer = setTimeout(() => reject(new Error("Monaco never diffed the warm-up models")), WARM_UP_TIMEOUT_MS);
      });
      diff.setModel({ original, modified });
      await updated;
      const mapping = diff.getDiffComputationResult()?.changes2[0];
      const inner = mapping?.innerChanges?.[0];
      const provider = diff._diffModel.get()?._diffProvider.get().diffProvider;
      if (mapping == null || inner == null || provider == null) throw new Error("Monaco's diff internals changed shape");
      const classes = { LineRange: mapping.original.constructor, LineRangeMapping: mapping.constructor, RangeMapping: inner.constructor };
      const prototype: DiffProvider = Object.getPrototypeOf(provider);
      const computeDiff = prototype.computeDiff;
      const regions = this.regions;
      prototype.computeDiff = async function (this: DiffProvider, originalModel, modifiedModel, options, token) {
        const result = await computeDiff.call(this, originalModel, modifiedModel, options, token);
        const shown = regions.get(originalModel);
        return shown == null ? result : withRegions(monaco, classes, result, shown);
      };
    } finally {
      clearTimeout(timer);
      diff.setModel(null);
      diff.dispose();
      original.dispose();
      modified.dispose();
    }
  }

  private async definition(monaco: Monaco, model: MonacoModel, position: MonacoPosition): Promise<MonacoLocation[] | null> {
    const at = this.treePosition(model, position);
    if (at == null) return null;
    const result = await this.call(at.owner, "textDocument/definition", { position: toLspPosition(at.position) });
    this.lastDefinitions = await this.locations(monaco, model, at.owner, result);
    return this.lastDefinitions;
  }

  private async references(monaco: Monaco, model: MonacoModel, position: MonacoPosition): Promise<MonacoLocation[] | null> {
    const at = this.treePosition(model, position);
    if (at == null) return null;
    const result = await this.call(at.owner, "textDocument/references", {
      position: toLspPosition(at.position),
      context: { includeDeclaration: true },
    });
    return await this.locations(monaco, model, at.owner, result, MAX_REFERENCE_MODELS);
  }

  private async hover(model: MonacoModel, position: MonacoPosition): Promise<MonacoHover | null> {
    const at = this.treePosition(model, position);
    if (at == null) return null;
    const hover = toHoverMarkdown(await this.call(at.owner, "textDocument/hover", { position: toLspPosition(at.position) }));
    if (hover == null) return null;
    const range = hover.range == null ? null : fromTree(at.owner, toMonacoRange(hover.range));
    return { contents: [{ value: hover.markdown }], range: range ?? undefined };
  }

  /** Null on a line the tree's file does not have, which no language server has seen. */
  private treePosition(
    model: MonacoModel,
    position: MonacoPosition,
  ): { owner: ModelOwner; position: MonacoPosition } | null {
    const owner = this.owners.get(model.uri.toString());
    if (owner == null) return null;
    const lineNumber = owner.treeLines == null ? position.lineNumber : owner.treeLines[position.lineNumber - 1];
    return lineNumber == null ? null : { owner, position: { lineNumber, column: position.column } };
  }

  private async call(owner: ModelOwner, method: LspMethod, params: Record<string, unknown>): Promise<unknown> {
    const features = this.featureRoots.get(owner.root);
    if (this.bridge == null || features == null) return null;
    const { root, tree, path } = owner;
    try {
      return await this.bridge.lsp({ projectId: features.projectId, root, tree, path, method, params });
    } catch (error) {
      console.warn(`[review-assist] ${method} failed`, error);
      return null;
    }
  }

  /** Peek renders only files that already have a model, so each target gets one first. */
  private async locations(
    monaco: Monaco,
    model: MonacoModel,
    owner: ModelOwner,
    result: unknown,
    limit = Infinity,
  ): Promise<MonacoLocation[]> {
    this.releaseTargets(monaco);
    const ownPath = absolutePath(owner);
    const targets = new Map<string, Promise<MonacoUri | null>>();
    const resolved = await Promise.all(
      toLocations(result)
        .slice(0, limit)
        .map(async (location) => {
          const uri = monaco.Uri.parse(location.uri);
          const range = toMonacoRange(location.range);
          const own = uri.path === ownPath;
          const inModel = own ? fromTree(owner, range) : null;
          if (inModel != null) return { uri: model.uri, range: inModel };
          let target = targets.get(location.uri);
          if (target == null) {
            target = this.target(monaco, own ? owner : { root: owner.root, tree: null, path: uri.path, treeLines: null });
            targets.set(location.uri, target);
          }
          const targetUri = await target;
          return targetUri == null ? null : { uri: targetUri, range };
        }),
    );
    return resolved.filter((location) => location != null);
  }

  /** A model of the whole file as `owner` reads it, the text the language server answered from. */
  private async target(monaco: Monaco, owner: ModelOwner): Promise<MonacoUri | null> {
    if (this.bridge == null) return null;
    const { root, tree, path } = owner;
    try {
      // Read every time, never found by path alone: the file may have changed since a model was made of it.
      const text = await this.bridge.file({ root, tree, path });
      const uri = contentUri(monaco, absolutePath(owner), text);
      const key = uri.toString();
      if (monaco.editor.getModel(uri) == null) this.targets.set(key, createModel(monaco, text, uri));
      if (!this.owners.has(key)) this.owners.set(key, { root, tree, path, treeLines: null });
      return uri;
    } catch (error) {
      console.warn(`[review-assist] could not open ${path}`, error);
      return null;
    }
  }

  /** Reloaded on the next peek rather than kept, so they never drift from the disk. */
  private releaseTargets(monaco: Monaco): void {
    const peeked = new Set(
      monaco.editor
        .getEditors()
        .flatMap((editor) => editor.getContribution(REFERENCES_CONTROLLER)?._model?.references ?? [])
        .map((reference) => reference.uri.toString()),
    );
    for (const [key, model] of this.targets) {
      if (model.isAttachedToEditor() || peeked.has(key)) continue;
      this.targets.delete(key);
      this.owners.delete(key);
      model.dispose();
    }
  }
}

function absolutePath(owner: ModelOwner): string {
  return owner.path.startsWith("/") ? owner.path : `${owner.root}/${owner.path}`;
}

function pathInRoot(owner: ModelOwner): string {
  return owner.path.startsWith(`${owner.root}/`) ? owner.path.slice(owner.root.length + 1) : owner.path;
}

function contentUri(monaco: Monaco, absolute: string, text: string): MonacoUri {
  return monaco.Uri.from({ scheme: "file", path: absolute, query: hashText(text) });
}

function createModel(monaco: Monaco, text: string, uri: MonacoUri): MonacoModel {
  const model = monaco.editor.createModel(text, undefined, uri);
  // Else an editor paints its lines uncoloured, and colours them only frames later.
  model.tokenization.forceTokenization(Math.min(model.getLineCount(), MAX_EAGER_TOKENIZED_LINES));
  return model;
}

interface DiffClasses {
  readonly LineRange: LineRange["constructor"];
  readonly LineRangeMapping: LineRangeMapping["constructor"];
  readonly RangeMapping: RangeMapping["constructor"];
}

/** Monaco's diff with its changes swapped for `regions`, keeping the moves that sit inside them. */
function withRegions(monaco: Monaco, classes: DiffClasses, diff: DocumentDiff, regions: readonly SyntaxRegion[]): DocumentDiff {
  const range = ({ startLineNumber, startColumn, endLineNumber, endColumn }: MonacoRange) =>
    new monaco.Range(startLineNumber, startColumn, endLineNumber, endColumn);
  const changes = regions.map(
    ({ original, modified, inner }) =>
      new classes.LineRangeMapping(
        new classes.LineRange(original[0], original[1]),
        new classes.LineRange(modified[0], modified[1]),
        inner.map((change) => new classes.RangeMapping(range(change.original), range(change.modified))),
      ),
  );
  const changed = (lines: LineRange, side: "original" | "modified") =>
    regions.some((region) => lines.startLineNumber >= region[side][0] && lines.endLineNumberExclusive <= region[side][1]);
  const moves = diff.moves.filter(
    ({ lineRangeMapping }) => changed(lineRangeMapping.original, "original") && changed(lineRangeMapping.modified, "modified"),
  );
  return { changes, moves, identical: changes.length === 0, quitEarly: false };
}

/** `range`, given in the tree's file, in the owner's model; null when the model lacks either end. */
function fromTree(owner: ModelOwner, range: MonacoRange): MonacoRange | null {
  if (owner.treeLines == null) return range;
  const start = owner.treeLines.indexOf(range.startLineNumber);
  const end = owner.treeLines.indexOf(range.endLineNumber);
  if (start < 0 || end < 0) return null;
  return { ...range, startLineNumber: start + 1, endLineNumber: end + 1 };
}

export const reviewMonaco = new ReviewMonaco();
