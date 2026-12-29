"use client";

import { useRef, type ReactNode } from "react";

import { Icon } from "../ui";

/**
 * The record's editing tools, kept off the page so the album leads. A native
 * modal dialog: it traps focus, closes on Escape, returns focus to the button,
 * and renders above the mobile navigation. It slides in from the right on a
 * wide screen and up from the bottom on a phone. It stays open across the
 * router refreshes its editors trigger, so several edits can be made in a row.
 */
export function ManageRecord({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);

  return (
    <>
      <button
        aria-haspopup="dialog"
        className="secondary-button manage-record__open"
        onClick={() => dialog.current?.showModal()}
        type="button"
      >
        <Icon name="settings" size={17} />
        Manage
      </button>
      <dialog
        aria-labelledby="manage-record-title"
        className="manage-record"
        onClick={(event) => {
          // A click on the backdrop lands on the dialog element itself.
          if (event.target === event.currentTarget) dialog.current?.close();
        }}
        ref={dialog}
      >
        <div className="manage-record__panel">
          <header className="manage-record__header">
            <div>
              <p className="section-kicker">Manage your record</p>
              <h2 id="manage-record-title">{title}</h2>
            </div>
            <button
              className="text-button"
              onClick={() => dialog.current?.close()}
              type="button"
            >
              Done
            </button>
          </header>
          <div className="manage-record__body">{children}</div>
        </div>
      </dialog>
    </>
  );
}

/** One titled group inside the Manage panel. */
export function ManageSection({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section className="manage-section">
      <h3>{title}</h3>
      {description ? <p className="field-help">{description}</p> : null}
      {children}
    </section>
  );
}
