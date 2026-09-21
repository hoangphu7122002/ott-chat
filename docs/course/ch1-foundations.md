# Chapter 1 — Introduction: what architecture is

## Course framing

| | |
|---|---|
| Aim | fundamentals and principles of software design — **architectural design and detail design** |
| Outline | cross-paradigm principles (high cohesion, low coupling, modularity, separation of concerns) → **SOLID** → tactics & views → **design by contract** |
| L.O.1 | Understand the principles required for software design |
| L.O.2 | Effective application of architectural design **strategies** |
| L.O.3 | Show many design **perspectives** (views) |
| L.O.4 | **Explain design choices according to design principles** ← the report is graded on this |

> L.O.4 is the sentence to keep in mind while writing. The report is not judged on what was
> built; it is judged on whether every choice is *explained against a principle*.

## 1.1 What design is for

> "The goal of software architecture is to **minimize the human resources** required to build
> and maintain the required system." — Martin

> "The measure of design quality is simply the measure of the **effort** required to meet the
> needs of the customer. If that effort is low, and stays low throughout the lifetime of the
> system, the design is good."

Four cited definitions:

| Source | Emphasis |
|---|---|
| **Martin Fowler** | architecture = the **shared understanding** expert developers have of the system design |
| **ANSI/IEEE 1471-2000** | fundamental organisation: **components, their relationships**, the environment, and the **principles governing design and evolution** |
| **SEI** | the structure(s): software elements, their **externally visible properties**, and relationships |
| **Garlan & Shaw** | beyond algorithms and data structures: gross organisation, control structure, **protocols for communication, synchronisation and data access**, assignment of functionality, physical distribution, scaling, performance, **selection among design alternatives** |

## 1.2 Four dimensions that define software architecture *(Richards & Ford)*

```
              ┌──────────────────────┐
              │  ARCHITECTURE        │
              │                      │
   Structure ─┤  characteristics     ├─ Architecture decisions
              │  ("-ilities")        │
              │                      │
              └──────────┬───────────┘
                    Design principles
```

| Dimension | Definition | Example |
|---|---|---|
| **Structure** | the **architecture style** used | microservices, layered, microkernel |
| **Architecture characteristics** | the **success criteria**, *orthogonal to functionality* | scalability, availability, performance, testability |
| **Architecture decisions** | **rules** for how the system must be built — constraints, "what is and isn't allowed" | "only the business and services layers may access persistence; the presentation layer must not call the database" |
| **Design principles** | **guidelines**, not rules | "prefer asynchronous messaging between services" |

### Decision vs principle — an exam-shaped distinction

| | Architecture decision | Design principle |
|---|---|---|
| Force | **hard rule** | guideline |
| Deviation | requires a **variance**, approved by an **architecture review board (ARB)** or chief architect | developer judgement |
| Example | "services must not call the database directly" | "prefer asynchronous messaging; REST or gRPC are acceptable when circumstances warrant" |

## 1.3 Eight expectations of an architect

1. **Make architecture decisions** — say *"use a reactive-based frontend framework"*, not *"use React"*. Guide, do not name products.
2. **Continually analyse the architecture** and recommend improvements
3. **Keep current with latest trends**
4. **Ensure compliance** with decisions and principles
5. **Diverse exposure** to technologies, platforms, environments
6. **Business domain knowledge**
7. **Interpersonal skills** — teamwork, facilitation, leadership
8. **Understand and navigate politics**

## The two Laws of Software Architecture

> **First Law — Everything in software architecture is a trade-off.**
> *Corollary: if an architect thinks they have found something that isn't a trade-off, more
> likely they just haven't identified the trade-off yet.*

> **Second Law — WHY is more important than HOW.**

Both laws should shape the report's structure: every decision section states the
alternatives, the trade-off, and the *why* — not the implementation.

## 1.4 Separation of concerns

All architectures differ in detail but share one objective: **separation of concerns**,
achieved by dividing software into **layers** — at minimum one layer for business rules and
another for user and system interfaces.

Systems built this way are *(Martin 2017)*:

- **Independent of frameworks**
- **Testable**
- **Independent of the UI**
- **Independent of the database**
- **Independent of any external agency**

> These five are a checklist to audit our own design against. See `MAPPING.md` §3.

## 1.5 Intersections

| Field | Intersection |
|---|---|
| **Operations / DevOps** | 1990s–2000s architectures assumed architects could not control operations. New styles **combine operational concerns into the architecture** — ESB-driven SOA, **microservices** |
| **Process** | architecture is mostly *orthogonal* to process; but the team's process affects many facets of it |
| **Data** | external storage — relational or increasingly **NoSQL**. DBAs work alongside architects on data architecture |
