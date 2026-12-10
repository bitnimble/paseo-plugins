// The subset of Monaco's API this plugin uses, declared by hand: its own typings need the DOM library.

export interface IDisposable {
  dispose(): void;
}

/** Opaque handle for the DOM node Monaco renders into. */
export interface EditorContainer {
  readonly nodeType: number;
}

export interface MonacoPosition {
  readonly lineNumber: number;
  readonly column: number;
}

export interface MonacoRange {
  readonly startLineNumber: number;
  readonly startColumn: number;
  readonly endLineNumber: number;
  readonly endColumn: number;
}

export interface MonacoUri {
  readonly path: string;
  toString(): string;
}

export interface MonacoModel {
  readonly uri: MonacoUri;
  /** Internal to Monaco: absent from its typings. */
  readonly tokenization: { forceTokenization(lineNumber: number): void };
  getLineCount(): number;
  isAttachedToEditor(): boolean;
  dispose(): void;
}

export interface MonacoLocation {
  uri: MonacoUri;
  range: MonacoRange;
}

export interface MonacoHover {
  contents: readonly { value: string }[];
  range?: MonacoRange;
}

export interface ViewZone {
  afterLineNumber: number;
  heightInPx: number;
  domNode: EditorContainer;
  marginDomNode?: EditorContainer;
  ordinal?: number;
  suppressMouseDown?: boolean;
  showInHiddenAreas?: boolean;
  onDomNodeTop?(top: number): void;
}

export interface ViewZoneAccessor {
  addZone(zone: ViewZone): string;
  removeZone(id: string): void;
  layoutZone(id: string): void;
}

export interface EditorMouseEvent {
  readonly target: {
    readonly type: number;
    readonly position: MonacoPosition | null;
    readonly element: { readonly classList: { contains(name: string): boolean } } | null;
  };
}

export interface Decoration {
  range: MonacoRange;
  options: {
    isWholeLine?: boolean;
    className?: string;
    marginClassName?: string;
    glyphMarginClassName?: string;
    glyphMarginHoverMessage?: { value: string };
    firstLineDecorationClassName?: string;
  };
}

/** An end line of 0 means the change has no lines on that side. */
export interface LineChange {
  readonly originalStartLineNumber: number;
  readonly originalEndLineNumber: number;
  readonly modifiedStartLineNumber: number;
  readonly modifiedEndLineNumber: number;
}

export interface DecorationsCollection {
  set(decorations: readonly Decoration[]): void;
  clear(): void;
}

export interface CodeEditor {
  setModel(model: MonacoModel | null): void;
  getModel(): MonacoModel | null;
  getContentHeight(): number;
  getScrollTop(): number;
  setScrollTop(scrollTop: number): void;
  getScrollLeft(): number;
  setScrollLeft(scrollLeft: number): void;
  getSelection(): MonacoRange | null;
  setPosition(position: MonacoPosition): void;
  getPosition(): MonacoPosition | null;
  getTopForLineNumber(lineNumber: number): number;
  onDidChangeCursorPosition(listener: () => void): IDisposable;
  /** Internal to Monaco: only a standalone editor has `createContextKey`, which a peek's editor is not. */
  readonly _contextKeyService?: { createKey?(key: string, defaultValue: boolean): { set(value: boolean): void } };
  getDomNode(): object | null;
  getTargetAtClientPoint(clientX: number, clientY: number): EditorMouseEvent["target"] | null;
  onDidContentSizeChange(listener: () => void): IDisposable;
  onDidChangeModel(listener: () => void): IDisposable;
  onDidDispose(listener: () => void): IDisposable;
  onDidScrollChange(listener: (event: { scrollTop: number }) => void): IDisposable;
  onMouseMove(listener: (event: EditorMouseEvent) => void): IDisposable;
  onMouseLeave(listener: () => void): IDisposable;
  onMouseDown(listener: (event: EditorMouseEvent) => void): IDisposable;
  changeViewZones(callback: (accessor: ViewZoneAccessor) => void): void;
  createDecorationsCollection(decorations?: readonly Decoration[]): DecorationsCollection;
  updateOptions(options: Readonly<Record<string, unknown>>): void;
  getRawOptions(): Readonly<Record<string, unknown>>;
  onDidChangeConfiguration(listener: () => void): IDisposable;
  /** Internal to Monaco: absent from its typings. */
  getContribution(id: typeof REFERENCES_CONTROLLER): ReferencesController | null;
  getContribution(id: typeof MESSAGE_CONTROLLER): MessageController | null;
  /** Internal to Monaco: only an editor embedded in another's peek has it. */
  getParentEditor?(): CodeEditor;
  dispose(): void;
}

export const REFERENCES_CONTROLLER = "editor.contrib.referencesController";
export const MESSAGE_CONTROLLER = "editor.contrib.messageController";

/** Internal to Monaco: the small note it shows at a position, as for "No definition found". */
export interface MessageController {
  showMessage(message: string, position: MonacoPosition): void;
}

/** Internal to Monaco: the peek a definition opens. */
export interface ReferencesController {
  readonly _widget: ReferencesWidget | undefined;
  _model: ReferencesModel | undefined;
  closeWidget(focusEditor?: boolean): void;
}

export interface ReferencesWidget {
  setModel(model: ReferencesModel): Promise<void>;
  setSelection(reference: MonacoLocation): Promise<void>;
  setMetaTitle(title: string): void;
}

export interface ReferencesModel {
  readonly title: string;
  readonly references: readonly MonacoLocation[];
  readonly constructor: new (links: MonacoLocation[], title: string) => ReferencesModel;
  dispose(): void;
}

/** Lines from 1, the end exclusive. */
export interface LineRange {
  readonly startLineNumber: number;
  readonly endLineNumberExclusive: number;
  readonly constructor: new (startLineNumber: number, endLineNumberExclusive: number) => LineRange;
}

export interface RangeMapping {
  readonly constructor: new (originalRange: MonacoRange, modifiedRange: MonacoRange) => RangeMapping;
}

export interface LineRangeMapping {
  readonly original: LineRange;
  readonly modified: LineRange;
  readonly innerChanges: readonly RangeMapping[] | undefined;
  readonly constructor: new (
    original: LineRange,
    modified: LineRange,
    innerChanges: readonly RangeMapping[] | undefined,
  ) => LineRangeMapping;
}

export interface DocumentDiff {
  readonly changes: readonly LineRangeMapping[];
  readonly moves: readonly { readonly lineRangeMapping: { readonly original: LineRange; readonly modified: LineRange } }[];
  readonly identical: boolean;
  readonly quitEarly: boolean;
}

export interface DiffProvider {
  computeDiff(original: MonacoModel, modified: MonacoModel, options: unknown, token: unknown): Promise<DocumentDiff>;
}

export interface DiffEditor {
  setModel(model: { original: MonacoModel; modified: MonacoModel } | null): void;
  getOriginalEditor(): CodeEditor;
  getModifiedEditor(): CodeEditor;
  getLineChanges(): readonly LineChange[] | null;
  getDiffComputationResult(): { readonly changes2: readonly LineRangeMapping[] } | null;
  /** Internal to Monaco: absent from its typings. */
  readonly _diffModel: { get(): { readonly _diffProvider: { get(): { readonly diffProvider: DiffProvider } } } | undefined };
  onDidUpdateDiff(listener: () => void): IDisposable;
  updateOptions(options: Readonly<Record<string, unknown>>): void;
  dispose(): void;
}

export interface MonacoThemeData {
  base: "vs" | "vs-dark";
  inherit: boolean;
  rules: readonly { token: string; foreground?: string; fontStyle?: string }[];
  colors: Readonly<Record<string, string>>;
}

type Provider<Result> = (model: MonacoModel, position: MonacoPosition) => Promise<Result | null>;

export interface Monaco {
  editor: {
    create(container: EditorContainer, options: Readonly<Record<string, unknown>>): CodeEditor;
    createDiffEditor(container: EditorContainer, options: Readonly<Record<string, unknown>>): DiffEditor;
    createModel(value: string, language: string | undefined, uri: MonacoUri): MonacoModel;
    getModel(uri: MonacoUri): MonacoModel | null;
    getEditors(): CodeEditor[];
    onDidCreateEditor(listener: (editor: CodeEditor) => void): IDisposable;
    readonly MouseTargetType: { readonly GUTTER_VIEW_ZONE: number; readonly CONTENT_VIEW_ZONE: number };
    addEditorAction(action: {
      id: string;
      label: string;
      contextMenuGroupId?: string;
      contextMenuOrder?: number;
      precondition?: string;
      run(editor: CodeEditor): void;
    }): IDisposable;
    registerEditorOpener(opener: {
      openCodeEditor(source: CodeEditor, resource: MonacoUri, selection: MonacoRange | MonacoPosition | undefined): Promise<boolean>;
    }): IDisposable;
    defineTheme(name: string, theme: MonacoThemeData): void;
    setTheme(name: string): void;
  };
  languages: {
    registerDefinitionProvider(selector: string, provider: { provideDefinition: Provider<MonacoLocation[]> }): IDisposable;
    registerReferenceProvider(selector: string, provider: { provideReferences: Provider<MonacoLocation[]> }): IDisposable;
    registerHoverProvider(selector: string, provider: { provideHover: Provider<MonacoHover> }): IDisposable;
  };
  Uri: {
    parse(value: string): MonacoUri;
    from(components: { scheme: string; path: string; query?: string }): MonacoUri;
  };
  Range: new (startLineNumber: number, startColumn: number, endLineNumber: number, endColumn: number) => MonacoRange;
}
