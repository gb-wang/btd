---
id: task-capture
type: module-design
status: draft
title: Task capture and inline recognition
---

## Responsibility

Capture turns one editable line into canonical task fields. Dates and importance
are recognized deterministically on the client, using the local calendar day;
the server receives resolved dates, never a relative phrase whose meaning could
change during retry. New tasks default to Backlog. Recognition and submission use
the same grammar, so a preview cannot promise metadata that the saved task lacks.

The Mac and browser composers represent completed date and importance expressions
as highlighted inline blocks. A block is one editing unit: Backspace or Delete
removes it whole, and the owner can type a replacement. Partial expressions remain
ordinary text until completed by whitespace or leaving the editor. A date word
alone can remain a task title; recognition must not consume the whole title.
The empty composer does not display raw grammar examples. Syntax help is available
on demand.

The native editor keeps a compact, stable 36-point viewport; multiline notes
scroll internally rather than reserving four empty lines. Due blocks use warm
urgency color and importance blocks use cool importance color.

## Boundary

Blocks retain canonical grammar as their semantic value rather than maintaining
a second hidden due-date or importance draft. Selection, copy/paste, undo and
submission must preserve that value. Active IME composition is neither converted
nor submitted. Changing only the left source must preserve a selected arrow
identity. Arrow queries are not part of the new task's schedule; only a chosen
existing task id creates a relationship. Invalid syntax
and ordinary punctuation remain editable text rather than being silently dropped.
Explicit valid due tokens, including `due:none`, take precedence over inferred
English dates. Common English date phrases are supported on Mac and browser;
English recurrence inference remains broader in the browser, while explicit
`every:` rules remain the cross-client contract. Native recognition visits only
the title line, leaving multiline notes literal.

A block's canonical source retains grammar boundaries even when adjacent editable
spaces are removed. Partial selections inside a block expand to the atomic unit.
Submitting commits relative expressions to resolved canonical values before the
first request; a failed unchanged retry cannot acquire a different due date after
midnight.

Only newly recognized blocks animate. Brief bounded recognition feedback must not
move the caret, delay typing or submission, repeatedly animate existing blocks,
or animate the dashboard. Reduce Motion removes spatial animation. Showcase loops
are demonstrations, not shipping capture behavior.

Failed captures retain their draft. Browser retry identity and uncertain request
handling remain the Store's responsibility; token rendering does not create a
second persistence or offline queue.

## Native regression verification

Run `./scripts/test-macos-capture-editor.sh` from the repository root. It rebuilds
the isolated preview, compiles the actual AppKit editor with the preview-built
BtdKit/BtdUI, and runs synthetic editing, canonical copy, separator/adjacent typing,
Unicode, undo/redo, IME guard and submit/retry checks. It does not install an app,
connect to a server or require Accessibility automation. UI test source additionally
covers the compact viewport and submission shortcuts; synthetic AppKit checks are
not evidence that AX routing or full SwiftUI interactions passed on a real desktop.
