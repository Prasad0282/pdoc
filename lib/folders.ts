// Pure folder-path logic, shared by the client and unit-tested in lib/folders.test.ts.
// Folders are marker docs (type "folder"): `title` is the leaf name, `folder` is the
// parent path. An item's `folder` is the full "/"-joined path of its containing folder.

export type FolderDocLike = { type: string; folder: string; title: string };

const parentOf = (p: string) => p.split("/").slice(0, -1).join("/");
const leafOf = (p: string) => p.split("/").at(-1) ?? p;

export const folderFullPath = (d: FolderDocLike) => (d.folder ? `${d.folder}/${d.title}` : d.title);

// Every doc at folder `path` or anywhere below it: the folder marker itself plus all
// descendant folders and items. The trailing "/" guard stops "foo" matching "foobar".
export function docsUnderPath<T extends FolderDocLike>(docs: T[], path: string): T[] {
  const pre = `${path}/`;
  return docs.filter((d) =>
    d.type === "folder"
      ? folderFullPath(d) === path || folderFullPath(d).startsWith(pre)
      : d.folder === path || d.folder.startsWith(pre),
  );
}

// The patch that relocates a doc currently sitting under `from` so it sits under `to`
// instead (used for folder rename and move — prefix-rewrite the stored path).
// `title` is only returned for the moved folder itself, so merges never clobber it.
export function rewriteUnder(d: FolderDocLike, from: string, to: string): { folder: string; title?: string } {
  if (d.type === "folder") {
    const fp = folderFullPath(d);
    if (fp === from) return { folder: parentOf(to), title: leafOf(to) };
    const parent = d.folder; // a descendant folder: its parent is `from` or below it
    return { folder: parent === from ? to : to + parent.slice(from.length) };
  }
  return { folder: d.folder === from ? to : to + d.folder.slice(from.length) };
}

// Is `dest` the folder itself or one of its own descendants? (can't move a folder into itself)
export const isSelfOrDescendant = (path: string, dest: string) => dest === path || dest.startsWith(`${path}/`);
