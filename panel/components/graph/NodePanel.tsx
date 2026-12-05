"use client";

import { useId } from "react";

import { Button } from "@/components/Button";
import { sourceLink } from "@/lib/graph/links";

import styles from "./GraphViewer.module.css";

/**
 * The focused node's side panel (S-228 / issue 522; story AC4; FR-18, AC-7;
 * spec §8.5 "Focus", "Source link rule"; OI-03, G-33; D-46).
 *
 * The text alternative to the canvas: the node's label, its `file_type` and
 * `source_file`, the source link built by `lib/graph/links.ts`, and its
 * visible relations in two lists, Incoming (links whose `target` is this
 * node) and Outgoing (links whose `source` is this node). Each relation is a
 * button "{relation} {neighbour label}", with " ({confidence})" when the
 * confidence is not EXTRACTED; activating it focuses that neighbour, so the
 * graph can be walked from the keyboard.
 *
 * Every string comes from the repository's `graph.json` and renders as React
 * text, never markup.
 */

export interface PanelRelation {
  edge: string;
  relation: string;
  confidence: string;
  neighbour: string;
  neighbourLabel: string;
}

export interface NodePanelProps {
  fullName: string;
  sha: string;
  node: {
    id: string;
    label: string;
    file_type: string;
    source_file: string;
    source_location: string | null;
  };
  incoming: PanelRelation[];
  outgoing: PanelRelation[];
  onFocusNode: (id: string) => void;
  onClear: () => void;
}

function RelationList({
  title,
  empty,
  relations,
  onFocusNode,
}: Readonly<{
  title: string;
  empty: string;
  relations: PanelRelation[];
  onFocusNode: (id: string) => void;
}>) {
  const id = useId();
  return (
    <div className={styles.relations}>
      <h4 id={id} className={styles.relationsTitle}>{`${title} (${relations.length})`}</h4>
      {relations.length === 0 ? (
        <p className={styles.panelNote}>{empty}</p>
      ) : (
        <ul aria-labelledby={id} className={styles.relationList}>
          {relations.map((r) => (
            <li key={r.edge}>
              <button
                type="button"
                className={styles.relation}
                onClick={() => onFocusNode(r.neighbour)}
              >
                {`${r.relation} ${r.neighbourLabel}`}
                {r.confidence !== "EXTRACTED" && (
                  <span className={styles.confidence}>{` (${r.confidence})`}</span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function NodePanel({
  fullName,
  sha,
  node,
  incoming,
  outgoing,
  onFocusNode,
  onClear,
}: Readonly<NodePanelProps>) {
  const href = sourceLink(fullName, sha, node.source_file, node.source_location);
  return (
    <section className={styles.panel} aria-label="Node details">
      <h3 className={styles.panelTitle}>{node.label}</h3>
      <p className={styles.panelMeta}>
        {node.file_type === "" ? "(no file type)" : node.file_type}
        {node.source_file !== "" && ` · ${node.source_file}`}
      </p>
      {href === null ? (
        <p className={styles.panelNote}>This node has no source file in the repository.</p>
      ) : (
        <a className={styles.sourceLink} href={href} target="_blank" rel="noopener noreferrer">
          View source on GitHub
        </a>
      )}
      <RelationList
        title="Incoming"
        empty="No incoming relations."
        relations={incoming}
        onFocusNode={onFocusNode}
      />
      <RelationList
        title="Outgoing"
        empty="No outgoing relations."
        relations={outgoing}
        onFocusNode={onFocusNode}
      />
      <Button type="button" variant="secondary" size="sm" onClick={onClear}>
        Clear focus
      </Button>
    </section>
  );
}
