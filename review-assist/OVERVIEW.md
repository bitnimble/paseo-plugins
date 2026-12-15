Review assist adds a **Review** panel to every git workspace that turns a large diff into a guided
review. An agent splits the changes into sections by intent and layer of the stack, gives each a
title and a short description, and orders them through the stack, bottom up or top down. You
step through the sections one at a time, tick **Viewed** on each file as you finish it or mark the
whole section at once, and jump to any file from the side pane; a section is done once all its files
are viewed. A toggle switches back to the plain full diff at any point.

The agent never writes diff text. It only answers with line ranges into the real diff, so every line
you review comes straight from git, and the sections always add up to exactly the full diff. Lines
the agent leaves out are shown under **Other changes**. Files `.gitattributes` marks
`linguist-generated`, and otherwise lockfiles and minified files, are kept in a **Generated files**
section without being sent to the agent.

Each section shows the code as it stands after the sections before it: their changes read as
unchanged lines, and changes from later sections are not there yet. Line numbers are always those
of the real old and new files.

## Using it

Open a workspace and choose **Open guided review** from the Command Center, or open **Review** from
the Explorer. Pick which diff to review:

- **vs main** compares the working tree, including uncommitted and untracked files, with the
  merge-base of the default branch. When both `main` and `origin/main` exist, it uses whichever
  forked from your branch most recently, so a stale copy of either doesn't pull the other's commits
  into the diff; the toolbar names the one in use.
- **Uncommitted** compares the working tree with `HEAD`.
- Any other local or remote branch, picked from a filterable list, compares the working tree with
  that branch's merge-base.

Guides, viewed marks and comments are kept separately for each choice, on the daemon host, so every
device sees the same ones. The choice itself is shared too: a Review tab on any device opens on the
diff last picked for the workspace. Each tab also reopens Guided or Full diff, its section, and where
it was scrolled to, unless the diff was switched elsewhere since.

**View** switches between unified and split layouts, wraps long lines, hides lines that only
changed in whitespace, as `git diff -w` would, and lists the side pane's files flat or as a tree.
These change how lines are shown, never which section they belong to. In the guided review,
**Sections** shows them **One at a time**, with **Previous** and **Next** above and beneath each, or
**All in one scroll**, each under its title and description, where **Previous** and **Next** above it
jump to the sections either side. Phones and narrow panels keep their own choice,
all in one scroll by default; wider panels default to one at a time. Drag the side pane's edge to
resize it, or hide and show it with the button at the toolbar's left; these choices are saved on the
daemon.

The side pane highlights the file at the top of the diff as you scroll. **Filter files** at its top
keeps the files whose path holds every word typed, and the guided review's sections holding any of
them.

**Mark section viewed**, beneath a section, ticks every file in it, and one at a time moves on to
the next section. The circle beside a section's title in the side pane ticks them or clears them
without leaving your place, and the arrow at the title's end folds the section's files away.

When the panel is too narrow to hold the side pane beside a readable diff, as on a phone or in
Paseo's sidebar, the layout is always unified. The toolbar's button at the left opens the side pane
over the diff, with the file you are reading highlighted, and in a guided review its section; it
closes when you jump to a section or file, or press beside it.

With **Syntax-aware diffs** on in the plugin's settings, and
[difftastic](https://difftastic.wilfred.me.uk/)'s `difft` on the daemon's `PATH`, the tokens that
changed within an edited line are difftastic's, and in the split layout each edited line sits beside
the line difftastic matched it to. Without `difft` the setting is off, with a **Check again** button
for after installing it.

In the web and desktop apps on a computer each file is a Monaco diff editor with collapsible
unchanged lines. With syntax-aware diffs its changed lines are git's, as the sections are; without
them Monaco diffs the file itself. Once you trust the project, Ctrl/Cmd+click a symbol to peek at its definition,
scroll the peek, and Ctrl/Cmd+click inside it to follow the next definition in the same peek,
and hover for its type; a peek into a file the review changes marks its added lines and shows its
removed ones, as the diff does. To comment on one of those changes, press the arrow that appears in
the peek's gutter beside it, or right-click it and choose **Go to Line in Review**: the review jumps to
the file in that line's section, expanding it if it was collapsed, and on to the line itself, marked
briefly, wherever Monaco shows the file's text. Opening a peeked definition in a file the review changes,
by double-clicking it, goes the same way to that line, changed or not, showing more of the file if it
was cut short. A peek shows each file as the language server read it, read afresh for every peek. All
this goes through a language server the daemon runs for the repository:
`typescript-language-server`, `pyright-langserver`, `gopls`, `rust-analyzer` or `clangd`, from the
repository's `node_modules/.bin` or the daemon's `PATH`. Removed lines have no language server
behind them. On phones and tablets, and while Monaco loads or when it cannot, the panel shows the diff with
Paseo's own syntax highlighting instead, marking the words that changed within an edited line, by
difftastic once the file's text has loaded with syntax-aware diffs on; the
row between hunks shows the lines hidden there, 20 at a time with its arrows or all at a tap. Once
you trust the project, long-press a word on any line but a removed one to peek at its definition in
a frame opened under the line, as Monaco's peek is, with its type at the top; the frame scrolls
through the lines around the definition, long-pressing a word in it follows that word's definition in
the same frame, and the arrows in the frame's title step through a word's other definitions. As in
Monaco's peek, the review's added and removed lines show in the frame. While words can be long-pressed, the code's
text can't be selected.
Changed images show before and after, as GitHub does, and pressing either opens it full size to zoom
and pan; a text file whose diff `.gitattributes` turns off (`-diff`) says so instead of passing for
binary. Git LFS files show only their pointer's size change until **Fetch and compare** downloads
both sides.

Mermaid flowcharts and class diagrams (`.mmd`, `.mermaid`) open as a drawing of the change, with
**Visual** and **Text** in the file's header to switch to the text diff. Removed nodes, links and
class members are red, added ones green, and changed ones amber; removed text is crossed out, and a
changed label, title, shape or link shows its old value crossed out above its new one. Only the
nodes one link from a change are kept with it at first; the **Context** **−** and **+** buttons
above each diagram keep fewer or more links out, fading the nodes two or more links away. The rest
of the diagram is left out, a short stub drawn like the cut link and ending in a double slash, with
room kept for it in the layout, marking each side of a node whose links were cut, so a large
diagram shows only what changed and its surroundings. It starts fitted to the pane's width; the
buttons above it zoom, as does pinching on a phone, and once zoomed in, a drag pans it. The panel
draws it in a hidden sandboxed frame, loaded the first time a diagram shows, as an SVG for the web
and a PNG for the phone apps; other diagram kinds and files that don't parse say so above the text
diff.

Markdown files (`.md`, `.markdown`) open as their text diff, with **Visual** in the file's header to
read the change as the document renders. Headings, paragraphs, list items, quotes, rules, code
blocks, raw HTML, front matter and tables are compared block by block: an edited block marks its
removed words struck out in red beside the added ones in green, and a code block its changed lines,
under an amber bar; whole added and removed blocks are tinted green and red, and a block that moved
to another heading level or was mostly rewritten shows as both. A table lines up its columns by
header, a renamed column with the one it replaces, and marks added and removed columns and rows,
and the changed words in each cell. Renumbering a list leaves its items unchanged. Unchanged blocks
fold away beyond two on each side of a change, unless a comment is among them, and the fold's row
shows them all. A change only to how the source is written, such as `*` for `_`, says so above the
text diff. Code blocks are colored by their fence's language, including SQL, shell and others
Paseo's highlighter lacks, and a `mermaid` block is drawn as its diagram, any kind mermaid draws,
with a changed flowchart or class diagram's changes painted over it. Web links open in the browser.
Images show from the web or from the working tree, up to 4 MB, an added one edged green; a removed one
is named, struck out. The arrow beside a heading folds its section away, up to the next heading as high, and an
image, a diagram, or a code block or table of six or more lines or rows, folds to a one-line summary
under the arrow above it; comments in what's folded stay showing.

Comments work in the visual view too: hover a block, or a line of a code block or row of a table,
and press **+** to comment on the lines it is written on. Drag the **+** over the blocks below or
above, or shift-click another **+**, to widen the comment to them; select text first to comment on
just that text. On a touchscreen, tap a block to comment on it, or a table cell to comment on that
cell; a block with links lists them first, to follow one or comment. Long-press to select text,
then **Comment on selection**. With a comment open, tapping another block offers to widen it there.
A removed block's comment is on the old file's lines.

The review scrolls as one document with one
scrollbar; in Monaco a long file scrolls up until it fills the pane, holds there while its lines
scroll past, then moves on. A file's header, with its name and **Viewed**, stays at the top of the
pane while its lines scroll past. Each file stops after 400 changed lines, or at its last comment, with a
button beneath that shows 2,000 more at a time. A guided review's section shown one at a time is cut
as a whole instead: up to 2,000 changed lines it shows every file in full, however long one is; past
that its largest files above 500 changed lines stop at 500, largest first, until the rest fits.
Files collapsed when the section opens don't count, and the cuts hold as files are folded and
unfolded after that. Each section keeps its own place, so paging back to one returns to
where you left it.

Language servers can run a project's code, so as in VS Code they stay off until you trust the
project. A banner offers to, and **View → Hover and go to definition** switches it either way;
syntax highlighting works regardless. Trust is decided per Paseo project, covering all of its
workspaces and worktrees, and kept on the daemon, which refuses to start a language server for a
project that isn't trusted and stops a project's running servers once it is untrusted.

Press **Generate guided review**. The diff goes to an agent on the model picked with **Model** in
the toolbar, and so to that model's provider. **Model** lists **Automatic** and the ready providers;
pressing a provider shows its models. The agent runs in the reviewed workspace while it works,
so you can open it to follow along, and it is archived once it answers. A diff too large for one
agent is split by path into parts, one agent each, up to four at a time, and one more agent merges
and orders their sections; a part whose agent fails leaves its lines under **Other changes**.
**Cancel** beside **Analysing changes…** stops the generation and archives its agents, as does
stopping one of its agents yourself; the guide shown before, if any, stays. The result is
cached per diff on the daemon; when the diff changes, the panel says so and offers to regenerate.
**Refresh** in the toolbar has **Refresh Git state**, to reread the diff, and **Regenerate guided
review**, to run the agent again on the current diff at any time. Reading the diff uses a copy of the
git index, so your staging area is never touched.

**Viewed** marks follow content, not sections: after a regeneration, a file stays viewed in a
section while the lines that section shows are unchanged, and goes back to unviewed once any of
them change.

## Review comments

Hover a line in Monaco and press **+** to comment on it; select several lines first to comment on
all of them. In the built-in view, tap a line number, and long-press another to widen the comment.
Ctrl+Enter, or Cmd+Enter on a Mac, saves the comment you are writing. Comments are drafts kept on the
daemon until you send them. **N comments** in the toolbar sends
them all to an agent in the workspace, with an optional message, as the same review attachment
Paseo's Changes panel sends; a running agent takes them into its current turn. Or pick **New
agent**, always offered and the only choice in a workspace with no agent, to choose a model, mode
and thinking level; sending starts one with them, so the comments go to that model's provider.
Each comment carries the lines it's on; when they're no longer at those line numbers in the working
tree, as with a guided review from before later changes, the agent is told so and to go by the lines
themselves.

**Edit selected lines**, on a comment on the new side, fills in the lines' current text for you to
edit; left empty, it deletes them. Sending writes the suggestions into the working tree itself, before
and without the agent, which only hears which lines were edited. A suggestion whose lines have
changed since stops the send until you edit or delete it. With only suggestions, the toolbar's
**Make N suggested edits** applies them without an agent.

## Settings

**Settings → Plugins → Review assist → Model** picks the agent model, as **Model** in the Review
toolbar does. **Automatic** uses the first of Claude Haiku 5.5, Claude Sonnet 5.5, GPT-6-Luna and
GPT-6-Sol that a ready provider offers, and otherwise the first ready provider's default model.

**Backup model** is **None** by default. When set, it takes over if the model's provider isn't ready, its
agent can't start or fails, as when it's out of quota, or it answers with something unusable, and the
diff then goes to the backup model's provider too. An agent out of time, or that Paseo lost track of,
isn't retried on the backup. Once a model fails, the rest of that generation stays on the backup.

**Section size** (about 500 changed lines by default) tells the model how large a section should get,
counting added and removed lines together, and the model is told roughly how many sections that
makes for the diff. It's a guide to how much to merge, never a reason to split: the model merges small
related changes toward it, keeps one file or one single-purpose change whole even at several times the
size, and keeps simple mechanical updates in one section however large, such as a changed signature
and every caller updated for it, a rename or import changes.

**Section order** (bottom up by default) sets the direction through the stack. Bottom up puts
definitions before their uses: database schema and migrations, then data types and DTOs, data access,
backend services, the contract between backend and frontend (GraphQL, Protobuf or Zod schemas and the
like), then frontend code. Top down runs the same layers in reverse, uses first. Either way tests follow
the code they test, and configuration, docs and other changes that fit no layer come last. Both
settings apply from the next generation.

The model sees the diff in its prompt and nothing else. **Surrounding lines** (5 by default) adds up to
that many unchanged lines on each side of every hunk, beyond the diff's own context, stopping at the
next hunk. **Enclosing declarations** (on by default) adds the signatures of the functions, classes,
modules and other declarations each hunk sits in, but not plain blocks such as `if`, taken from the
file's syntax tree. Languages review assist can't parse get none. A line the model has already seen
isn't repeated, and neither kind can be picked as part of a section.

Guided review agents only read their prompt, so review assist denies any permission request they
make, such as an edit a Stop hook talked them into, and lets them carry on.

**Load web images**, on by default, shows a markdown file's images from the web in the visual view as
it opens. Off, each waits for a tap, so reading a change doesn't tell an image's server you did.

Guided reviews, viewed marks, draft comments, each workspace's diff choice and project trust are
stored on the daemon host under
`~/.cache/paseo-review-assist` (or `$XDG_CACHE_HOME`).
