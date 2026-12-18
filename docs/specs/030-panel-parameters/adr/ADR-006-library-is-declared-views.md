# ADR-006 — The template library is the list of views that declare an interface

## Context

A library could be a new stored list (like the Repeater data sets: a name, a view, a parameter schema),
with its own REST route, editor page and copy semantics.

## Decision

For now the library is **derived**: a view is a template when it declares parameters in its properties
(`ViewProperty.parameters`). The toolbar's **Insert a template** dialog lists them and inserts a Panel with
the chosen view and its interface pre-filled. Nothing is stored.

## Reasons

* The view is already the template: its controls use the names, its properties declare the interface. A
  second record would duplicate it and could go out of sync.
* No storage change, no API, no migration: it works with the project as saved.
* The Panel instance keeps referencing the view by name, so editing the template updates every instance.

## Consequences

* Renaming or deleting a view affects its instances (as any Panel already does).
* A richer library later (categories, previews, versions) can be added as project data without changing
  this dialog's contract: it already answers a view.
