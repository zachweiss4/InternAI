# Search quality evaluation (offline replay)

Snapshot: `tests/eval/fixtures/production-snapshot-2026-12-15.json` — 607 unique listings: the first 40 results production (commit 574d1ef) returned for each of 28 queries on 2026-12-15T23:47:42.916Z.
Grading: independent title/location rubric in `tests/eval/rubric.ts` (heuristic, written by Claude; not human judgments). "Ambiguous" items are excluded from precision. Rubric v2 (see its header) fixed two rubric bugs found while reviewing v1 output: bare state-like codes ("DE-Berlin", "Montreal, QC, CA") were read as U.S. states, and cross-field matches (bare "data" for analytics, data science for ML, generic "hardware" for mechanical) were counted as relevant instead of ambiguous.

- **Prod** = what production returned for the query.
- **New (same)** = the new filter/ranking applied to exactly the listings production returned.
- **Dropped good** = rubric-relevant listings production returned that the new code removes (potential regressions; listed below).
- **Pool recall** = share of rubric-relevant listings in the whole 607-listing pool that the new filter keeps for that query. Production cannot be scored the same way (its candidates came from providers, not this pool).

| Query | Prod n | Prod precision | Prod irrelevant | New n | New precision | New irrelevant | Dropped good | Pool relevant | New pool recall |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| software engineering | 40 | 100% | 0 | 40 | 100% | 0 | 0 | 130 | 85% |
| swe | 40 | 100% | 0 | 40 | 100% | 0 | 0 | 130 | 85% |
| sde | 40 | 100% | 0 | 40 | 100% | 0 | 0 | 130 | 85% |
| front-end developer | 40 | 100% | 0 | 40 | 100% | 0 | 0 | 15 | 60% |
| data analytics | 40 | 100% | 0 | 40 | 100% | 0 | 0 | 47 | 91% |
| business intelligence | 40 | 100% | 0 | 40 | 100% | 0 | 0 | 47 | 91% |
| data science | 40 | 100% | 0 | 40 | 100% | 0 | 0 | 37 | 100% |
| machine learning | 40 | 97% | 1 | 39 | 100% | 0 | 0 | 75 | 99% |
| ai | 40 | 97% | 1 | 39 | 100% | 0 | 0 | 75 | 99% |
| product management | 40 | 97% | 1 | 40 | 97% | 1 | 0 | 36 | 100% |
| apm | 40 | 97% | 1 | 40 | 97% | 1 | 0 | 36 | 100% |
| mechanical engineering | 40 | 95% | 2 | 40 | 95% | 2 | 0 | 38 | 92% |
| electrical engineering | 40 | 100% | 0 | 40 | 100% | 0 | 0 | 51 | 90% |
| finance | 40 | 97% | 1 | 40 | 97% | 1 | 0 | 75 | 96% |
| accounting | 40 | 98% | 1 | 40 | 98% | 1 | 0 | 40 | 100% |
| marketing | 40 | 100% | 0 | 40 | 100% | 0 | 0 | 38 | 100% |
| ux design | 40 | 100% | 0 | 40 | 100% | 0 | 0 | 34 | 100% |
| cybersecurity | 40 | 100% | 0 | 40 | 100% | 0 | 0 | 40 | 100% |
| product management or data science | 40 | 96% | 1 | 40 | 96% | 1 | 0 | 73 | 100% |
| sofware enginering | 40 | 100% | 0 | 40 | 100% | 0 | 0 | 130 | 85% |
| data science @ Florida | 19 | 100% | 0 | 18 | 100% | 0 | 0 | 17 | 100% |
| software engineering @ Remote | 26 | 92% | 2 | 26 | 92% | 2 | 0 | 24 | 100% |
| software engineering @ Texas | 25 | 100% | 0 | 25 | 100% | 0 | 0 | 33 | 91% |
| software engineering @ New York | 40 | 100% | 0 | 40 | 100% | 0 | 0 | 46 | 96% |
| internship | 40 | 100% | 0 | 40 | 100% | 0 | 0 | 507 | 100% |
| software engineering (worldwide) | 40 | 100% | 0 | 40 | 100% | 0 | 0 | 167 | 87% |
| business technology @ Miami, FL | 3 | n/a | 0 | 3 | n/a | 0 | 0 | 1 | 0% |
| accounting @ Remote | 24 | 100% | 0 | 24 | 100% | 0 | 0 | 24 | 100% |

Across all queries production returned 865 rubric-relevant listings; the new code drops 0 of them (reviewed below).

## Presentation metrics

What a person sees in the first 40 results, before (as production returned them) and after (the same listings through the current code, one card per role as the search page shows them). Job-board links = apply link on an aggregator such as Indeed or JobLeads; job-site name = a card whose company is "LinkedIn", "Indeed" and so on; repeated role = an extra card with the same company and title; older = posted 60 or more days before the capture. The replay cannot show the live effect of employer-link preference (it has one link per listing), so the live before/after table in CLAUDE-CHANGELOG.md is the fuller measure.

| Query | Prod job-board links | Prod job-site name | Prod repeated role | Prod older | New job-board links | New job-site name | New repeated role | New older |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| software engineering | 3 | 0 | 1 | 0 | 3 | 0 | 0 | 0 |
| swe | 3 | 0 | 1 | 0 | 3 | 0 | 0 | 0 |
| sde | 2 | 0 | 1 | 0 | 2 | 0 | 0 | 0 |
| front-end developer | 2 | 0 | 1 | 0 | 2 | 0 | 0 | 0 |
| data analytics | 7 | 0 | 0 | 0 | 7 | 0 | 0 | 0 |
| business intelligence | 7 | 0 | 0 | 0 | 7 | 0 | 0 | 0 |
| data science | 6 | 0 | 0 | 0 | 6 | 0 | 0 | 0 |
| machine learning | 1 | 0 | 0 | 0 | 1 | 0 | 0 | 0 |
| ai | 1 | 0 | 0 | 0 | 1 | 0 | 0 | 0 |
| product management | 4 | 0 | 1 | 0 | 4 | 0 | 0 | 0 |
| apm | 4 | 0 | 1 | 0 | 4 | 0 | 0 | 0 |
| mechanical engineering | 15 | 2 | 1 | 2 | 14 | 2 | 0 | 2 |
| electrical engineering | 6 | 0 | 0 | 0 | 6 | 0 | 0 | 0 |
| finance | 15 | 0 | 0 | 0 | 15 | 0 | 0 | 0 |
| accounting | 15 | 0 | 1 | 0 | 14 | 0 | 0 | 0 |
| marketing | 20 | 2 | 0 | 0 | 20 | 2 | 0 | 0 |
| ux design | 14 | 0 | 2 | 0 | 13 | 0 | 0 | 0 |
| cybersecurity | 21 | 1 | 2 | 0 | 19 | 1 | 0 | 0 |
| product management or data science | 3 | 0 | 0 | 0 | 3 | 0 | 0 | 0 |
| sofware enginering | 2 | 0 | 1 | 0 | 2 | 0 | 0 | 0 |
| data science @ Florida | 9 | 0 | 1 | 3 | 8 | 0 | 0 | 2 |
| software engineering @ Remote | 3 | 0 | 0 | 1 | 3 | 0 | 0 | 1 |
| software engineering @ Texas | 11 | 0 | 1 | 0 | 11 | 0 | 0 | 0 |
| software engineering @ New York | 11 | 0 | 1 | 0 | 11 | 0 | 0 | 0 |
| internship | 0 | 0 | 1 | 0 | 0 | 0 | 0 | 0 |
| software engineering (worldwide) | 1 | 0 | 1 | 0 | 1 | 0 | 0 | 0 |
| business technology @ Miami, FL | 2 | 1 | 0 | 1 | 2 | 1 | 0 | 1 |
| accounting @ Remote | 15 | 0 | 0 | 0 | 15 | 0 | 0 | 0 |
| **Total** | 203 | 6 | 18 | 7 | 197 | 6 | 0 | 6 |

## Per-query differences

### software engineering

Pool listings the rubric calls relevant but the filter rejects (first 12):
- Student Cloud Data Integration and Infrastructure Analytics Intern — University of Arkansas — Fayetteville, AR
- Utility Infrastructure Data Analyst Intern — Osmose Utilities Services, Inc. — Atlanta, GA
- Data Engineer Intern - Cloud Data Platform - ML & AI — Farm Credit Bank of Texas — Austin, TX
- Software Product Intern — Western Governors University — Salt Lake City, UT
- Intern -  Mobile Device Product Management — Optimum — Ridgewood, NY
- Cloud Hardware Development Engineer Intern (Mechanical/Thermal), Annapurna Labs - 2027 — Amazon — Austin, Texas, USA
- Student Intern - Software & Hardware Engineer — Celestica — Austin, TX
- Embedded Systems Engineer Intern - Summer 2027 — Terranova — Berkeley, CA
- Embedded Systems Engineer Intern - Wireless Product — Passive Logic — Holladay, UT
- Engineering Research Intern — Software & Hardware Systems — Georgia Institute of Technology — Warner Robins, GA
- Post Bachelors Research Associate Intern - Embedded Systems Engineer — Pacific Northwest National Laboratory — Richland, WA
- Embedded Software Intern — Motorola Solutions — Schaumburg, IL
- …and 7 more

### swe

Pool listings the rubric calls relevant but the filter rejects (first 12):
- Student Cloud Data Integration and Infrastructure Analytics Intern — University of Arkansas — Fayetteville, AR
- Utility Infrastructure Data Analyst Intern — Osmose Utilities Services, Inc. — Atlanta, GA
- Data Engineer Intern - Cloud Data Platform - ML & AI — Farm Credit Bank of Texas — Austin, TX
- Software Product Intern — Western Governors University — Salt Lake City, UT
- Intern -  Mobile Device Product Management — Optimum — Ridgewood, NY
- Cloud Hardware Development Engineer Intern (Mechanical/Thermal), Annapurna Labs - 2027 — Amazon — Austin, Texas, USA
- Student Intern - Software & Hardware Engineer — Celestica — Austin, TX
- Embedded Systems Engineer Intern - Summer 2027 — Terranova — Berkeley, CA
- Embedded Systems Engineer Intern - Wireless Product — Passive Logic — Holladay, UT
- Engineering Research Intern — Software & Hardware Systems — Georgia Institute of Technology — Warner Robins, GA
- Post Bachelors Research Associate Intern - Embedded Systems Engineer — Pacific Northwest National Laboratory — Richland, WA
- Embedded Software Intern — Motorola Solutions — Schaumburg, IL
- …and 7 more

### sde

Pool listings the rubric calls relevant but the filter rejects (first 12):
- Student Cloud Data Integration and Infrastructure Analytics Intern — University of Arkansas — Fayetteville, AR
- Utility Infrastructure Data Analyst Intern — Osmose Utilities Services, Inc. — Atlanta, GA
- Data Engineer Intern - Cloud Data Platform - ML & AI — Farm Credit Bank of Texas — Austin, TX
- Software Product Intern — Western Governors University — Salt Lake City, UT
- Intern -  Mobile Device Product Management — Optimum — Ridgewood, NY
- Cloud Hardware Development Engineer Intern (Mechanical/Thermal), Annapurna Labs - 2027 — Amazon — Austin, Texas, USA
- Student Intern - Software & Hardware Engineer — Celestica — Austin, TX
- Embedded Systems Engineer Intern - Summer 2027 — Terranova — Berkeley, CA
- Embedded Systems Engineer Intern - Wireless Product — Passive Logic — Holladay, UT
- Engineering Research Intern — Software & Hardware Systems — Georgia Institute of Technology — Warner Robins, GA
- Post Bachelors Research Associate Intern - Embedded Systems Engineer — Pacific Northwest National Laboratory — Richland, WA
- Embedded Software Intern — Motorola Solutions — Schaumburg, IL
- …and 7 more

### front-end developer

Pool listings the rubric calls relevant but the filter rejects (first 12):
- Activision 2027 Summer Internships - UI/UX Tech Design — Activision — Middleton, WI
- UI/UX Industrial Design Co-op — Baxter — Batesville, IN
- Intern - UX/UI Web Design — UHS — King of Prussia, PA
- UX/UI Design Intern- December 2026 — Reingold Inc — Alexandria, VA
- Summer 2027 Graduate Intern, UX/UI Design — Federal Reserve Board — Washington, DC
- UX/UI Design Intern at Reingold Inc Alexandria, VA — Reingold Inc — Alexandria, VA

### data analytics

Pool listings the rubric calls relevant but the filter rejects (first 12):
- Product Management Intern: Market Strategy & Insights (Paid Summer) — Hewlett Packard Co. — Spring, TX
- Financial Reporting Intern (Summer 2027) — Robinhood — Menlo Park, CA
- In-Person Project Accounting Intern – Close & Reporting — Thinklance LLP — Milford, CT
- Marketing Intern: Growth & Market Insights — Cummins — Michigan

### business intelligence

Pool listings the rubric calls relevant but the filter rejects (first 12):
- Product Management Intern: Market Strategy & Insights (Paid Summer) — Hewlett Packard Co. — Spring, TX
- Financial Reporting Intern (Summer 2027) — Robinhood — Menlo Park, CA
- In-Person Project Accounting Intern – Close & Reporting — Thinklance LLP — Milford, CT
- Marketing Intern: Growth & Market Insights — Cummins — Michigan

### machine learning

Pool listings the rubric calls relevant but the filter rejects (first 12):
- Student Research Assistant (Machine Learning) - Bortolato Lab — University of Florida — Alachua County, FL

### ai

Pool listings the rubric calls relevant but the filter rejects (first 12):
- Student Research Assistant (Machine Learning) - Bortolato Lab — University of Florida — Alachua County, FL

### product management

Still returned (rubric says irrelevant):
- Commercial Product Development Intern — Elevance Health — Atlanta, GA

### apm

Still returned (rubric says irrelevant):
- Commercial Product Development Intern — Elevance Health — Atlanta, GA

### mechanical engineering

Still returned (rubric says irrelevant):
- Manufacturing Engineering Intern — HP — Vancouver, WA
- Autonomy & Robotics Engineer Intern — AeroVironment — Germantown, MD; Dayton, OH; Pottstown, PA; Albuquerque, NM; Sunrise, FL; Arlington County, Arlington, VA; Melbourne, FL; Petaluma, CA; Minneapolis, MN; Herndon, VA; Huntsville, AL; San Diego, CA; Moorpark, CA; Simi Valley, CA
Pool listings the rubric calls relevant but the filter rejects (first 12):
- Manufacturing Software Engineering Intern — RAVE Aerospace — Brea, CA
- Content Integration Engineer Intern - Vehicle Firmware — Tesla — Palo Alto, CA
- Finance Intern: Paid 12-Week, Hands-On in Manufacturing — Sonoco — Hartsville, SC

### electrical engineering

Pool listings the rubric calls relevant but the filter rejects (first 12):
- Energy Innovation Data Science Research Internship — EPRI — Charlotte, NC
- Energy Innovation Data Science Internship — EPRI — Charlotte, NC
- Model Risk/Validation Intern - Model Risk Management/Validation — First Citizens BancShares — Raleigh, NC
- Rhode Island Energy - Summer 2027 Accounting or Finance Intern — PPL Corporation — Johnston, RI
- Energy and Utilities Software Product Design and AI Development Intern — Honeywell — Raleigh, NC

### finance

Still returned (rubric says irrelevant):
- Post-Investments Technology Intern — iCapital Network — NYC
Pool listings the rubric calls relevant but the filter rejects (first 12):
- Staff Research Scientist Intern - PhD Quantum Security, Communications, and/or Networking — Visa — Foster City, CA
- Low-Latency Software Engineer Intern — AI-Driven Trading Tools — DV Commodities — New York, NY
- Quantum Physicist Intern — Infleqtion — Madison, WI

### accounting

Still returned (rubric says irrelevant):
- Software Quality Assurance Engineering Intern — AeroVironment — Melbourne, FL

### product management or data science

Still returned (rubric says irrelevant):
- Commercial Product Development Intern — Elevance Health — Atlanta, GA

### sofware enginering

Pool listings the rubric calls relevant but the filter rejects (first 12):
- Student Cloud Data Integration and Infrastructure Analytics Intern — University of Arkansas — Fayetteville, AR
- Utility Infrastructure Data Analyst Intern — Osmose Utilities Services, Inc. — Atlanta, GA
- Data Engineer Intern - Cloud Data Platform - ML & AI — Farm Credit Bank of Texas — Austin, TX
- Software Product Intern — Western Governors University — Salt Lake City, UT
- Intern -  Mobile Device Product Management — Optimum — Ridgewood, NY
- Cloud Hardware Development Engineer Intern (Mechanical/Thermal), Annapurna Labs - 2027 — Amazon — Austin, Texas, USA
- Student Intern - Software & Hardware Engineer — Celestica — Austin, TX
- Embedded Systems Engineer Intern - Summer 2027 — Terranova — Berkeley, CA
- Embedded Systems Engineer Intern - Wireless Product — Passive Logic — Holladay, UT
- Engineering Research Intern — Software & Hardware Systems — Georgia Institute of Technology — Warner Robins, GA
- Post Bachelors Research Associate Intern - Embedded Systems Engineer — Pacific Northwest National Laboratory — Richland, WA
- Embedded Software Intern — Motorola Solutions — Schaumburg, IL
- …and 7 more

### software engineering @ Remote

Still returned (rubric says irrelevant):
- AI Developer Intern — Entrust — Remote in Germany; Shakopee, MN
- Frontend Engineer Intern — Certa — London, UK; Remote in India; SF; Jaipur, Rajasthan, India

### software engineering @ Texas

Pool listings the rubric calls relevant but the filter rejects (first 12):
- Data Engineer Intern - Cloud Data Platform - ML & AI — Farm Credit Bank of Texas — Austin, TX
- Cloud Hardware Development Engineer Intern (Mechanical/Thermal), Annapurna Labs - 2027 — Amazon — Austin, Texas, USA
- Student Intern - Software & Hardware Engineer — Celestica — Austin, TX

### software engineering @ New York

Pool listings the rubric calls relevant but the filter rejects (first 12):
- Intern -  Mobile Device Product Management — Optimum — Ridgewood, NY
- Robotics Engineer Intern - Hardware & Software — Trace Labs — NYC

### internship

Pool listings the rubric calls relevant but the filter rejects (first 12):
- Student Research Assistant (Machine Learning) - Bortolato Lab — University of Florida — Alachua County, FL

### software engineering (worldwide)

Pool listings the rubric calls relevant but the filter rejects (first 12):
- Student Cloud Data Integration and Infrastructure Analytics Intern — University of Arkansas — Fayetteville, AR
- Utility Infrastructure Data Analyst Intern — Osmose Utilities Services, Inc. — Atlanta, GA
- Data Engineer Intern - Cloud Data Platform - ML & AI — Farm Credit Bank of Texas — Austin, TX
- Software Product Intern — Western Governors University — Salt Lake City, UT
- Intern -  Mobile Device Product Management — Optimum — Ridgewood, NY
- Cloud Hardware Development Engineer Intern (Mechanical/Thermal), Annapurna Labs - 2027 — Amazon — Austin, Texas, USA
- Robotics Engineer Intern - Hardware & Software — Trace Labs — NYC
- Student Intern - Software & Hardware Engineer — Celestica — Austin, TX
- Embedded Systems Engineer Intern - Summer 2027 — Terranova — Berkeley, CA
- Embedded Systems Engineer Intern - Wireless Product — Passive Logic — Holladay, UT
- Engineering Research Intern — Software & Hardware Systems — Georgia Institute of Technology — Warner Robins, GA
- Post Bachelors Research Associate Intern - Embedded Systems Engineer — Pacific Northwest National Laboratory — Richland, WA
- …and 9 more

### business technology @ Miami, FL

Pool listings the rubric calls relevant but the filter rejects (first 12):
- Site IT & OT Operations Intern (Cybersecurity Focus) — Procter & Gamble — Miami, FL

