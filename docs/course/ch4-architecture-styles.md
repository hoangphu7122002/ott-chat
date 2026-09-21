# Chapter 4 — Architectural styles

## 4.1 Style vs pattern — a distinction to use precisely in the report

| | Definition |
|---|---|
| **Architecture style** | the **overarching structure**: how UI and backend source are organised (layers of a monolithic deployment, or separately deployed services) and how that source interacts with a datastore |
| **Architecture pattern** | **lower-level design structures** that form specific solutions *within* a style — e.g. how to achieve high scalability or performance within a set of operations or between services |

> So: *microservices* is a **style**; *CQRS*, *pub/sub*, *dead-lettering* are **patterns inside it**.
> Getting this wording right costs nothing and signals that the course material was read.

### Fundamental patterns

| | |
|---|---|
| **Big Ball of Mud** *(anti-pattern)* | chaotic structure with no clear architecture; haphazard growth and ad-hoc fixes; hard to manage and scale. Usually created **unintentionally**, from a lack of governance around code quality |
| **Unitary architecture** | software and hardware unified — mainframes, early PCs. Now rare |
| **Client/Server** | desktop + database server · browser + web server (**two-tier**) · **three-tier** (database tier, application tier, frontend), popular from the late 1990s |

---

## 4.2 Monolithic vs distributed

| | |
|---|---|
| **Monolithic** | a **single deployment unit** of all code |
| **Distributed** | **multiple deployment units** connected through remote access protocols |

> Distributed styles are much more powerful for performance, scalability and availability —
> **and have significant trade-offs for that power.**

### The 8 fallacies of distributed computing

**The single most directly applicable section of the course to this project.**

| # | Fallacy | Reality |
|---|---|---|
| **1** | *The network is reliable* | It is generally **unreliable** → timeouts and **circuit breakers**, especially in microservices |
| **2** | *Latency is zero* | Local calls and remote calls differ by orders of magnitude; this drives feasibility and performance |
| **3** | *Bandwidth is infinite* | Breaking a system into smaller units **increases** bandwidth use between services → minimise data transmitted |
| **4** | *The network is secure* | VPNs, trusted networks and firewalls make architects **forget** that it is not |
| **5** | *The topology never changes* | Assuming a fixed topology causes timeouts and outages → stay in **constant communication with operations** |
| **6** | *There is only one administrator* | Many network administrators; coordinating them complicates issue resolution |
| **7** | *Transport cost is zero* | Architects **confuse transport cost with latency**; server and network topology need real analysis |
| **8** | *The network is homogeneous* | Multiple vendors → integration problems and packet loss → reliability and latency suffer |

### Three further considerations — **and the lecturer's exercise**

| | Problem |
|---|---|
| **Distributed logging** | logs scattered across locations and formats make root-cause analysis far harder than a monolith's single log |
| **Distributed transactions** | a monolith gets **ACID** for free; distributed systems trade data integrity for scalability via **eventual consistency** — **ACID vs BASE** |
| **Contract maintenance and versioning** | contracts are owned by decoupled services and different teams; **version deprecation requires complex communication** |

> **Exercise (slide 18): "Search & discuss solutions for distributed logging, distributed
> transactions and contract maintenance & versioning."**
> Our architecture already answers all three — see `MAPPING.md` §4. This is free marks.

---

## 4.3 Layered architecture style

### Topology

Components in **logical horizontal layers**, each with a distinct role. Four standard layers:

```
   ┌──────────────────┐
   │  Presentation    │   UI and browser communication logic
   ├──────────────────┤
   │  Business        │   executes business rules for the request
   ├──────────────────┤
   │  Persistence     │   data access and storage
   ├──────────────────┤
   │  Database        │
   └──────────────────┘
```

The number and type of layers is flexible. Deployment variants: all-in-one; presentation
separate with business+persistence combined; or all four in a single deployment.

### Technical vs domain partitioning — an important distinction

> **Layered architecture is technically partitioned**: components are grouped by *technical
> role* (presentation, business), not by *domain*. **Domains are spread across layers**, which
> makes domain-driven design difficult.

### Layers of isolation

A layer is **closed** or **open**.

> A **closed** layer means a top-down request **cannot skip a layer** — it must pass through the
> layer immediately below to reach the next.

| Layers of isolation | |
|---|---|
| Goal | a change in one layer should not affect others; each layer knows as little as possible about the others |
| Why closed layers matter | they maintain isolation, prevent tight coupling and interdependency, and make change easier |

### Adding layers

Shared objects inside the business layer, or a **new services layer**, are the usual growth path.

### Anti-pattern: the architecture sinkhole

> Requests move layer to layer as **simple pass-through processing with no business logic**
> performed in each layer.

Example: the presentation layer asks for a customer's name and address; the business layer
does nothing but forward; the persistence layer makes a simple SQL call.

> **The 80–20 rule:** every layered architecture has some sinkholes. **20% is acceptable. If
> 80% of requests are sinkholes, the layered style is the wrong choice for that domain.**

---

## 4.4 Pipeline architecture style

**Pipes and filters.**

```
 ┌──────────┐ pipe ┌─────────────┐ pipe ┌────────┐ pipe ┌──────────┐
 │ Producer │─────►│ Transformer │─────►│ Tester │─────►│ Consumer │
 └──────────┘      └─────────────┘      └────────┘      └──────────┘
```

| Element | Role |
|---|---|
| **Pipe** | the communication channel. **Unidirectional and point-to-point** (not broadcast) for performance. Any payload format, but architects favour **small payloads** |
| **Producer** | the starting point, outbound only — also called the *source* |
| **Transformer** | accepts input, optionally transforms, forwards — functional programmers' **`map`** |
| **Tester** | accepts input, tests criteria, optionally produces output — similar to **`reduce`** |
| **Consumer** | the termination point; persists the result or displays it |

**Examples:** Unix shells (Bash, Zsh) · MapReduce tools · streaming into **Apache Kafka**.

---

## 4.5 Microkernel architecture style

> A relatively **simple monolithic** architecture of two components: a **core system** and
> **plug-in components**. Also called the **plug-in architecture**.

Provides **extensibility, adaptability, and isolation** of features and custom processing logic.

```
                ┌──────────┐ ┌──────────┐ ┌──────────┐
                │ plug-in  │ │ plug-in  │ │ plug-in  │
                └────┬─────┘ └────┬─────┘ └────┬─────┘
                     └───────┬────┴────────────┘
                     ┌───────▼────────┐
                     │   CORE SYSTEM  │   ← may itself be layered,
                     └────────────────┘     or separately deployed domain services
```

| | |
|---|---|
| **Core system** | may be implemented as a layered architecture **or** as separately deployed domain services. A separate UI can itself be a microkernel |
| **Plug-ins** | standalone, independent, containing specialised processing and custom code. Used to **isolate highly volatile code** → better maintainability and testability. **Plug-ins must be independent of each other** |

### Plug-in binding

| | |
|---|---|
| **Runtime-based** | added or removed at runtime with no redeploy of the core. Managed by frameworks: **OSGi**, Penrose, Jigsaw (Java), Prism (.NET) |
| **Compile-based** | simpler to manage, but the whole monolith redeploys on any change |

Implemented as shared libraries (JAR, DLL, Gem), Java packages, or C# namespaces.

Communication is usually **point-to-point** (a method call to the plug-in's entry-point class),
but may be **REST or messaging** instead:
- **Gains:** better decoupling, scalability and throughput; runtime changes without special frameworks; asynchronous communication
- **Costs:** harder to implement and deploy for third-party on-prem products; more complexity and cost overall

### Registry

> The core system needs to know which plug-in modules are available and how to reach them.

A **plug-in registry** holds each module's **name, data contract, and remote access protocol**.
It can be as simple as an internal map (key → plug-in reference) or as complex as a discovery
tool such as **Apache ZooKeeper** or **Consul**.

### Contract

Contracts between plug-ins and the core are **standard across a domain of plug-ins** and
include **behaviour, input data, and output data**. Implemented in XML, JSON, or objects.

### Data

> A change to the **central database should only impact the core system, not the plug-ins.**
> A plug-in may own an **external** data store of its own.

---

## Architecture characteristics ratings

Each style in the book carries a star rating across characteristics (deployability,
elasticity, performance, scalability, simplicity, testability, …). **The report should produce
one of these tables for our own architecture** — it is the format the lecturer uses, so it
will be recognised instantly. See `MAPPING.md` §5.
