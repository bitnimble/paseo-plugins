Markdown review renders a markdown document and lets you comment on it the way review assist does
on a diff: comment on any block, suggest replacement text for its lines, and send the comments to an
agent in the workspace.

## Using it

Open a `.md` or `.markdown` file, then pick **Open with → Markdown review**. The document renders
with headings, lists, quotes, code blocks and tables. Code blocks are colored by their fence's
language, including SQL, shell and others Paseo's highlighter lacks, and a `mermaid` block is drawn
as its diagram: any kind mermaid draws, from flowcharts and sequence diagrams to mindmaps, Gantt
charts and pies. Images show from the web or from files beside the document, up to 4 MB. The arrow
beside a heading folds its section away, up to the next heading as high, and an image, a diagram,
or a code block or table of six or more lines or rows, folds to a one-line summary under the arrow
above it; comments in what's folded stay showing. A link to another markdown document opens it in place, with **Back** in the
toolbar to return; web links open in the browser.

Ctrl+F, or Cmd+F on a Mac, finds text in the document, ignoring case: every match is marked, Enter
and Shift+Enter or the arrows step through them, scrolling each into view and unfolding what hides
it, and Escape closes the bar. It finds in the panel you last clicked or typed in. On a touchscreen,
**Find** in the toolbar opens it.

Hover a block, or a line of a code block or row of a table, and press **+** to comment on the lines
it is written on. Drag the **+** over the blocks below or above, or shift-click another **+**, to
widen the comment to them; select text first to comment on just that text. On a touchscreen, tap a
block to comment on it, or a table cell to comment on that cell; a block with links lists them
first, to follow one or comment. Long-press to select text, then **Comment on selection**. With a
comment open, tapping another block offers to widen it there. Ctrl+Enter, or Cmd+Enter on a Mac,
saves the comment you are writing. The view follows the file as it changes on disk.

Comments are drafts kept on the daemon until you send them. **N comments** in the toolbar sends this
document's comments to an agent in the workspace, with an optional message, as the same review
attachment Paseo's Changes panel sends; a running agent takes them into its current turn. Or pick
**New agent**, always offered and the only choice in a workspace with no agent, to choose a model,
mode and thinking level; sending starts one with them. A comment whose lines have changed or moved
in the file since it was written tells the agent so, and to go by the lines it quotes.

**Edit selected lines**, on a comment, fills in the lines' current text for you to edit; left empty,
it deletes them. Sending writes the suggestions into the file itself, before and without the agent,
which only hears which lines were edited. With only suggestions, the toolbar's **Make N suggested
edits** applies them without an agent.

## Settings

**Settings → Plugins → Markdown review → Load web images**, on by default, shows a document's images
from the web as it opens. Off, each waits for a tap, so opening a document doesn't tell an image's
server you read it.

**Updates**, on the same page, asks Paseo whether the source the plugin was
installed from has a newer version, and links to the changes. Nothing is installed until you press
**Update**, which runs Paseo's own plugin updater on the daemon host.

Draft comments are stored on the daemon host under `~/.cache/paseo-markdown-review` (or
`$XDG_CACHE_HOME`), kept per repository for documents in one and per directory otherwise.
