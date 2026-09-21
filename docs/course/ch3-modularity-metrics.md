# Chapter 3 — Architectural thinking & modularity

**The densest chapter, and the only one with formulas.** Expect the exam here.

---

## 3.1 Architecture vs design

**Traditional (broken) view:** a *unidirectional* arrow from architect to developer, across a
physical and virtual barrier.

> "It is the unidirectional arrow passing through the virtual and physical barriers separating
> the architect from the developer that causes all of the problems associated with architecture."

- Architect's decisions never reach the teams
- Teams' decisions that change the architecture never get back to the architect
- → the architecture stops providing what it was set out to do

**The fix:** break both barriers; form a **strong bidirectional relationship**; architect and
developers on the **same virtual team**; the architect mentors and coaches.

### Levels of knowledge — the knowledge triangle

```
        ┌─────────────────────────┐
        │  stuff you KNOW         │   ← technical DEPTH
        ├─────────────────────────┤
        │  stuff you know you     │
        │  DON'T know             │   ← technical BREADTH
        ├─────────────────────────┤
        │  stuff you don't know   │
        │  you don't know         │
        └─────────────────────────┘
```

| | Focus |
|---|---|
| **Developer** | technical **depth** — *what* you know |
| **Architect** | technical **breadth** — *how much* you know |

> Architects must match capabilities to technical constraints, so a broad understanding of
> many solutions is valuable. The wise course is to **sacrifice some hard-won expertise** and
> use that time to broaden the portfolio.

---

## 3.2 Analysing trade-offs

> **"It depends."** — the famous answer to every architecture question.
> It depends on: deployment environment · business drivers · company culture · budget ·
> timeframe · developer skill set · dozens of other factors.

> *"There are no right or wrong answers in architecture — only trade-offs."* (Neal Ford)
> *"Architecture is the stuff you can't Google."* (Mark Richards)
> *"Programmers know the benefits of everything and the trade-offs of nothing. Architects need
> to understand both."*

### Trade-off examples given in the slides

| Axis | Tension |
|---|---|
| **Performance vs maintainability** | optimisation uses complex techniques → code becomes hard to understand and maintain |
| **Scalability vs simplicity** | good scalability brings load balancing, microservices → not simple |
| **Security vs user experience** | multi-layer authentication reduces UX |
| **Development cost vs quality** | cutting cost → open source → quality impact |

### Business drivers

Business drivers are the major inputs and actions that drive operational and financial
success (salespeople, number of stores, online traffic, units and price sold).

> **Thinking like an architect is understanding the business drivers required for the system's
> success and translating those requirements into architecture characteristics** — scalability,
> performance, availability.

---

## 3.3 Balancing architecture and hands-on coding

**The bottleneck trap:** the architect takes ownership of code on the project's critical path
and becomes a bottleneck.

Six ways out:
1. **Delegate the critical path and framework code**; code business functionality one to three iterations ahead instead
2. Frequent **proof-of-concepts**
3. Take **technical-debt and architecture stories**, freeing the team for functional user stories
4. **Bug fixes** within an iteration
5. **Automation** — simple command-line tools and analysers for the team
6. Frequent **code reviews**

---

## 3.4 Modularity

> *"95% of the words about software architecture are spent extolling the benefits of
> 'modularity' and that little, if anything, is said about how to achieve it."* — Myers, 1978

**Module** = a logical grouping of related code (package in Java, namespace in .NET, **package
in Go**). Three language-agnostic metric families: **cohesion**, **coupling**, **connascence**.

---

### Cohesion — how related the parts inside a module are

> A cohesive module is one where all the parts should be packaged together, because breaking
> them into smaller pieces would require coupling them via calls between modules.

| | |
|---|---|
| **High cohesion** | desirable; promotes encapsulation. Drawback: high coupling *between methods of the class* → higher testing effort |
| **Low cohesion** | inappropriate design, high complexity, **high likelihood of errors** → split the class |

> Attempting to divide an already-cohesive module only increases coupling and decreases readability.

#### The seven kinds, best to worst

| Kind | Definition |
|---|---|
| **Functional** | every part is related and the module contains everything essential to function |
| **Sequential** | one module's output is the next one's input |
| **Communicational** | modules form a chain, each operating on or contributing to some output (add a record, then email about it) |
| **Procedural** | code must execute in a particular order |
| **Temporal** | related only by timing — e.g. things initialised at startup |
| **Logical** | logically but not functionally related — e.g. `StringUtils`: static methods on `String`, otherwise unrelated |
| **Coincidental** | unrelated except by being in the same source file. **The most negative form** |

#### LCOM — Lack of Cohesion in Methods

| Metric | Definition |
|---|---|
| **LCOM1** (Chidamber & Kemerer, 1991) | number of method pairs that do **not** share attributes |
| **LCOM2** | `P − Q`, where P = pairs not sharing attributes, Q = pairs that do |
| **LCOM3** (Li & Henry, 1993) | number of **disjoint components** in the graph where methods are nodes and sharing an attribute is an edge |
| **LCOM4** (Hitz & Montazeri, 1995) | as LCOM3, **plus edges for method invocations** |
| **LCOM5** (Henderson-Sellers, 1996) | `(a − kℓ) / (ℓ − kℓ)` — ℓ = attributes, k = methods, a = sum of distinct attributes accessed by each method |

Number of method pairs: `NP = C(M,2) = M! / (2!(M−2)!)`

**LCOM4 is the practical one.** Two methods A and B are *related* if they access the same
class-level variable, **or** A calls B (or vice versa). Draw the graph; **LCOM4 = number of
connected groups**.

| LCOM4 | Meaning |
|---|---|
| **1** | cohesive class — the "good" class |
| **≥ 2** | a problem; split into that many smaller classes |
| **0** | no methods at all — also a "bad" class |

**Tools:** JArchitect · TAACO · [CK](https://github.com/mauricioaniche/ck) · Metric Reloaded (IntelliJ) · Java Methods Reference Diagram

---

### Coupling — connections between modules

| | |
|---|---|
| **Afferent coupling `Ca`** | **incoming** connections — how many things depend on me |
| **Efferent coupling `Ce`** | **outgoing** connections — how many things I depend on |

| Guidance from the slides | |
|---|---|
| `Ce > 20` | indicates **instability**: any external change may force a change here. Keep `Ce` in 0–20 |
| high `Ca` | indicates **stability**: many components depend on this one. Recommended range ~0–500 |

#### Instability

```
        Ce
I = ───────────          0 ≤ I ≤ 1
     Ce + Ca
```

| I | Meaning |
|---|---|
| near **1** | many outgoing, few incoming → **unstable**, highly susceptible to change |
| near **0** | many incoming, few outgoing → **stable**, unlikely to change, but changes here have considerable impact |

> **Preferred: I in 0–0.3 or 0.7–1.** Medium-stability components should be avoided.

#### Abstractness

```
        ma                    ma = abstract elements (interfaces, abstract classes)
A = ─────────                 mc = concrete elements
     ma + mc                  0 ≤ A ≤ 1
```

- A near **1** → many abstractions, little concrete implementation → flexible, extensible, but may lack functionality
- A near **0** → concrete, few abstractions (the extreme: 5,000 lines in one `main()` → A ≈ 0)

#### Distance from the Main Sequence

```
D = | A + I − 1 |
```

```
  A 1 ┤●                              the closer to the line, the better balanced
      │  ╲   ZONE OF USELESSNESS      (upper-right: too abstract to use)
      │    ╲
      │      ╲  main sequence
      │        ╲
      │          ╲
      │  ZONE OF    ╲
      │  PAIN         ╲                (lower-left: too much implementation,
    0 ┼────────────────●  I            not enough abstraction → brittle)
      0                1
```

| Zone | Symptom |
|---|---|
| **Zone of uselessness** (upper-right) | code too abstract to use |
| **Zone of pain** (lower-left) | too much implementation, not enough abstraction → brittle, hard to maintain |

#### Limitations of metrics — say this in the report

> Tools are "extremely blunt compared to analysis tools from other engineering disciplines."
> Metrics derived from structure **still require interpretation**: cyclomatic complexity cannot
> distinguish **essential** complexity (the problem is complex) from **accidental** complexity
> (the code is more complex than it should be). Establish **baselines** so you can tell which
> you have.

---

### Connascence *(Meilir Page-Jones)*

> **Two components are connascent if a change in one would require the other to be modified in
> order to maintain the overall correctness of the system.**

| | |
|---|---|
| **Static** | source-code-level coupling — a refinement of Ca/Ce. *How* things are coupled |
| **Dynamic** | execution-time coupling — analyses calls at runtime |

#### Static, weakest to strongest

| Kind | Components must agree on | Example |
|---|---|---|
| **CoN** — Name | the **name** of an entity | method names. Most common **and the most desirable**, because modern refactoring tools rename system-wide trivially |
| **CoT** — Type | the **type** of an entity | statically typed parameters |
| **CoM / CoC** — Meaning / Convention | the **meaning** of particular values | hard-coded `int TRUE = 1; int FALSE = 0` — imagine flipping them |
| **CoP** — Position | the **order** of values | `updateSeat(String name, String seatLocation)` called as `updateSeat("14D", "Ford, N")` — types correct, semantics wrong |
| **CoA** — Algorithm | a particular **algorithm** | a hashing algorithm that must run identically on client and server; change either and the handshake breaks |

#### Dynamic

| Kind | Meaning |
|---|---|
| **CoE** — Execution | the **order** of execution of multiple components matters |
| **CoT** — Timing | the **timing** matters — e.g. a race condition between two threads |
| **CoV** — Values | several values relate to one another and **must change together** |
| **CoI** — Identity | multiple components must **reference the same entity** |

**Three properties of connascence:** **strength** · **locality** · **degree**.
*(Refactor toward weaker forms; keep strong forms local; reduce the number of things involved.)*

#### Unifying the two views

> Static connascence represents degrees of incoming or outgoing coupling. Structured design
> only cares **whether** things are coupled (in or out); connascence cares **how** they are coupled.
