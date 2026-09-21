# Chapter 2 — SOLID principles

> "Good software systems begin with clean code. If the bricks aren't well made, the
> architecture of the building doesn't matter much. On the other hand, you can make a
> substantial mess with well-made bricks."

SOLID governs **mid-level structure** — how functions and data are arranged into classes and
how those classes interconnect. The goal is structures that:
1. **tolerate change**, 2. **are easy to understand**, 3. **can be reused as components**.

Each principle exists at two levels. The course stresses the second, and so should the report.

---

## S — Single Responsibility Principle

> **A module should be responsible to one, and only one, actor.**

Note the wording: *actor*, not "do one thing". A module has one reason to change because one
**group of people** asks for that change.

> *An active corollary to Conway's law: the best structure for a software system is heavily
> influenced by the social structure of the organisation that uses it.*

"Module" here = at its simplest, **a source file**.

**Classic violation:** one class serving three actors (e.g. `Employee` with
`calculatePay()` for accounting, `reportHours()` for HR, `save()` for the DBA). Three actors
→ three reasons to change → split.

**Cost of splitting:** three classes to instantiate and track → commonly resolved with the
**Facade pattern**, or by keeping the most important business rules closest to the data.

### The same principle at three levels

| Level | Name |
|---|---|
| Functions and classes | **Single Responsibility Principle** |
| Components | **Common Closure Principle** |
| Architecture | **Axis of Change** — which creates **architectural boundaries** |

> That last row is the bridge from SOLID to architecture, and it is the sentence to quote when
> justifying a service boundary.

---

## O — Open–Closed Principle

Coined by Bertrand Meyer, 1988.

> **A software artifact should be open for extension but closed for modification.**

You extend behaviour without editing existing source. Mechanisms: inheritance, interfaces,
the **Strategy pattern**.

**Case study from the slides:** a financial summary rendered on a scrolling web page with
negative numbers in red; stakeholders then ask for a paginated black-and-white **printed
report** with headers, footers, column labels, and negatives in parentheses. Same data,
different presentation → the data-producing component must not change.

### At the architectural level

> **If component A should be protected from changes in component B, then B should depend on A.**

> "The OCP is one of the driving forces behind the architecture of systems… partitioning the
> system into components, and arranging those components into a **dependency hierarchy that
> protects higher-level components from changes in lower-level components**."

Architects separate functionality **by how, why, and when it changes**.

---

## L — Liskov Substitution Principle

> **Objects of a child class must be able to replace the parent class without changing the
> correctness of the program.**

The subtype must preserve the supertype's behaviour, not merely its signature.

Canonical counter-example in the slides: **Square inheriting from Rectangle**. A square is a
rectangle mathematically, but `setWidth`/`setHeight` cannot behave independently, so code
written against `Rectangle` breaks.

---

## I — Interface Segregation Principle

> **Interfaces should be small and specific, so classes implement only methods they really
> need.** Avoid large interfaces with unrelated methods.

### ISP and language *(a distinction the exam may test)*

| | Effect |
|---|---|
| **Statically typed** (Java) | declarations must be imported → **source-code dependencies** → forced recompilation and redeployment. ISP matters a lot |
| **Dynamically typed** (Ruby, Python) | declarations inferred at runtime → no source dependency → no forced redeploy. ISP matters less |

### ISP and architecture

Depending on something that carries more than you need drags its changes into your
deployment. The architectural form: **do not couple a component to a fat contract**.

---

## D — Dependency Inversion Principle

> **The most flexible systems are those in which source-code dependencies refer only to
> abstractions, not to concretions.**

Two clauses:
1. **High-level modules must not depend on low-level modules. Both depend on abstractions.**
2. **Abstractions must not depend on details. Details depend on abstractions.**

### Factories

Creating a concrete object requires a source-code dependency on its concrete definition —
which is exactly what DIP forbids. Volatile concrete objects therefore need special handling:
in object-oriented languages this is the **Abstract Factory**.

---

## Summary table

| | One line | Architectural form |
|---|---|---|
| **SRP** | one actor per module | Common Closure Principle → **Axis of Change** → architectural boundaries |
| **OCP** | extend without modifying | dependency hierarchy protecting high-level from low-level |
| **LSP** | subtypes must be substitutable | a replaceable component must honour the contract |
| **ISP** | small, specific interfaces | do not couple to a fat contract |
| **DIP** | depend on abstractions | the **dependency rule** of Clean Architecture |

## Exercises the lecturer set

- *Each student gives one case of an **SRP violation** and proposes a solution.*
- *Each student gives one case of the **OCP**.*
