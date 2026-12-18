# ADR-005 — The interface is declared on the view, checked in the instance dialog

## Context

Template parameters were implicit: an instance's names were discovered by scanning the view JSON, with no
required/optional marker, no default and no warning when an instance forgot one.

## Decision

A view **declares** its template interface in its properties (`ViewProperty.parameters`: name, default,
required). The Panel dialog reads it: it lists the declared names, adds a row with the default for each
name not filled, marks the required ones and warns while one has no target. The runtime does not enforce
it.

## Reasons

* The interface belongs to the view (the template), not to each instance: one declaration, many instances.
* A dialog warning catches a mistake at design time; a runtime check would add failure modes to a view
  that has always resolved a missing placeholder to nothing.
* The declaration is optional: a view without one keeps the scanned placeholders.

## Consequences

* `TemplateParams.declared`, `syncDeclared`, `missingRequired` are pure and tested.
* The View properties dialog edits the list (name, default, required).
* A future template library can show the declared interface before inserting an instance.
