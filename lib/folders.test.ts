import { test } from "node:test";
import assert from "node:assert/strict";
import { docsUnderPath, folderFullPath, isSelfOrDescendant, rewriteUnder, type FolderDocLike } from "./folders";

const folder = (folder: string, title: string): FolderDocLike => ({ type: "folder", folder, title });
const item = (folder: string): FolderDocLike => ({ type: "file", folder, title: "x" });

// Taxes/, Taxes/2024/, items inside each, plus a decoy "TaxesOld" that must never match.
const docs: FolderDocLike[] = [
  folder("", "Taxes"),
  folder("Taxes", "2024"),
  item("Taxes"),
  item("Taxes/2024"),
  folder("", "TaxesOld"),
  item("TaxesOld"),
];

test("docsUnderPath takes the folder + all descendants, not sibling prefixes", () => {
  const under = docsUnderPath(docs, "Taxes");
  assert.deepEqual(
    under.map(folderFullPath).sort(),
    ["Taxes", "Taxes/2024", "Taxes/2024/x", "Taxes/x"].sort(),
  );
  // "TaxesOld" shares the prefix but is not under "Taxes"
  assert.ok(!under.some((d) => folderFullPath(d).startsWith("TaxesOld")));
});

test("rewriteUnder renames a folder and carries every descendant along", () => {
  const under = docsUnderPath(docs, "Taxes");
  const moved = under.map((d) => ({ ...d, ...rewriteUnder(d, "Taxes", "Tax") }));
  assert.deepEqual(
    moved.map(folderFullPath).sort(),
    ["Tax", "Tax/2024", "Tax/2024/x", "Tax/x"].sort(),
  );
  // the folder itself got the new leaf; descendants kept theirs
  assert.equal(moved.find((d) => d.type === "folder" && d.folder === "")!.title, "Tax");
  assert.equal(moved.find((d) => d.type === "folder" && d.folder === "Tax")!.title, "2024");
});

test("rewriteUnder moves a folder into a new parent", () => {
  const under = docsUnderPath(docs, "Taxes");
  const moved = under.map((d) => ({ ...d, ...rewriteUnder(d, "Taxes", "Archive/Taxes") }));
  assert.deepEqual(
    moved.map(folderFullPath).sort(),
    ["Archive/Taxes", "Archive/Taxes/2024", "Archive/Taxes/2024/x", "Archive/Taxes/x"].sort(),
  );
});

test("rewriteUnder leaves item/descendant titles untouched (no clobber on merge)", () => {
  const patch = rewriteUnder(item("Taxes/2024"), "Taxes", "Tax");
  assert.deepEqual(patch, { folder: "Tax/2024" });
  assert.equal("title" in patch, false);
});

test("isSelfOrDescendant blocks moving a folder into itself or below", () => {
  assert.ok(isSelfOrDescendant("Taxes", "Taxes"));
  assert.ok(isSelfOrDescendant("Taxes", "Taxes/2024"));
  assert.ok(!isSelfOrDescendant("Taxes", "TaxesOld"));
  assert.ok(!isSelfOrDescendant("Taxes", "Archive"));
});
