# JobLoop

JobLoop is a job-search agent for India. It runs on your computer, or every day on GitHub Actions with a hosted site. It fetches live roles located in India and fully remote roles from any country, scores them against your resume and preferences, prepares application drafts, and keeps a record you can review.

- **You stay in control:** JobLoop never sends an application by itself. Each run prepares drafts for forms it supports (Greenhouse, Lever, Ashby). You check each draft and approve it, or apply on the job page yourself. Automatic submission is removed.
- **Manual roles:** jobs on other company sites are listed with an "Open job page" button. After you apply there, press **Mark applied** to track it in your applications.

Everything stays on this computer: the database (`data/jobloop.db`), resumes (`data/resumes/`) and screenshots (`data/screenshots/`).

## Setup

Needs Node.js 22 or newer (tested on Node 26) on macOS, Linux or Windows.

```bash
npm install
npm run browser:install   # downloads the Chromium browser once
npm run build             # builds the web UI into dist/web
npm start                 # http://127.0.0.1:8787
```

Open http://127.0.0.1:8787 and finish the five-step setup: resume, contact details, target roles, automation, review.

For development with hot reload, use `npm run dev` (web on http://127.0.0.1:5173, API on 8787).

## India-only design and experience answers

- **India based:** the app answers location questions with India and treats you as authorised to work in India. It keeps jobs located in India and fully remote jobs from any country. On-site or hybrid jobs outside India are dropped. A remote role listed for another region stays, with a note to check that it accepts candidates in India.
- **Total vs relevant experience:** during setup you give two numbers. Total experience is all work experience and is read from your resume when possible. Relevant experience is paid experience in the role you are targeting; enter 0 if you are switching fields. Questions about total or industry experience use the total. Questions about a specific skill, field or “relevant experience” use the relevant number. “Do you have N+ years…” questions become Yes or No from the same rule.

## Daily use

1. Keep the server running. `npm start` serves the UI and the scheduler in one process.
2. JobLoop runs once a day at your chosen time (default 09:00 Asia/Kolkata). If the app was closed at that time, the run starts shortly after it opens.
3. Open **Overview** to see the daily brief and the latest run. Open **Matches** to review roles and apply or skip. Open **Applications** to approve, answer questions, retry failures and update stages.
4. To run without a terminal window on macOS, install the background service after `npm run build`:

```bash
npm run service:install     # starts at login, keeps the schedule running
npm run service:uninstall   # removes it; your data stays
```

Logs from the background service are in `logs/jobloop.out.log` and `logs/jobloop.err.log`.

## Hosted site (free, runs without your computer)

JobLoop runs by itself on GitHub Actions and publishes a site on GitHub Pages:
https://theanirbanpanda.github.io/jobloop/

- **Schedule:** the `JobLoop agent` workflow runs every day at 09:00 IST. If that run fails or is not complete, it tries again at 11:00 IST and 13:00 IST. A later slot does nothing when today's scheduled run is already complete. GitHub can delay a scheduled run by a few minutes and can drop one under load, so the search button is the fallback.
- **How it runs:** a fresh Ubuntu runner with Node runs `scripts/run-agent.ts`. The workflow restores the ledger from the `state` branch before the run, saves it back after the run, builds the static UI and deploys it to GitHub Pages.
- **Manual search:** press **Search jobs now** on the site at any time. It opens a prefilled GitHub issue with the `run-agent` label. Submit the issue and the workflow starts; the issue closes when the run ends, and the site shows the new results in about 5 minutes. You can also use **Actions → JobLoop agent → Run workflow**.
- **Pause switch:** press **Pause automatic runs** in the site banner. It opens an issue with the `pause-agent` label; submit it and scheduled runs stop. Press **Resume automatic runs** to start them again. The search button still works while paused. The workflow stores this switch in issues with the labels `pause-agent`, `resume-agent` and `agent-paused`.
- **Preferences page:** the **Preferences** item in the sidebar shows every value the agent searches with: target roles, cities, work arrangement, minimum score, per-run draft limit, job age limit, exclusions, sources, company career pages, experience and resume skills. Change any value there and press **Save preferences**. It opens a GitHub issue with the `update-preferences` label; submit it and the workflow saves the values and updates the site in about 2 minutes. The same page has an **Upload resume** button: it opens a GitHub issue with the `upload-resume` label; drag a PDF, DOCX or TXT file into the issue box and submit. JobLoop extracts the text, updates the active resume and uses it for scoring and cover letters.
- **Add a job link:** paste any job posting link on the **Preferences** page and press **Add job link**. It opens an issue with the `add-job` label. JobLoop fetches that posting (JSON-LD, Greenhouse, Lever, Ashby, SmartRecruiters, Workday or the page itself), scores it against your resume and adds it to Matches. Use this for a job that a recruiter sent you or one that a board hides from automated search.
- **Read-only elsewhere:** matches, prepared applications, runs and logs are shown as a snapshot. Approving, applying and skipping stay in the local app.
- **Showcase profile:** `config/showcase.json` holds the starting profile and resume that the hosted agent uses. Contact details are blank on purpose. Do not put a real phone number, email address or private resume there: the repository and the Pages site are public.
- **No automatic submission:** the agent never sends applications, local or hosted. It prepares drafts for your review.
- **Cost:** free. GitHub Actions is free and unlimited for public repositories on standard runners, and GitHub Pages is free for public repositories.

Hosted-build files: `.github/workflows/agent.yml`, `config/showcase.json`, `scripts/run-agent.ts`, `scripts/apply-issue.ts`, `scripts/control.sh`, `scripts/cloud-bootstrap.ts`, `scripts/export-static.ts`, `scripts/save-state.sh`, `scripts/keep-schedule.sh`.

### Use your own copy

1. Fork this repository (or create a public repository from it). Keep it public: GitHub Pages and unlimited Actions minutes on the free plan need a public repository.
2. Edit `config/showcase.json` with your name, city, target roles, experience and resume text. Contact details stay blank on the page on purpose; the repository is public. You can change preferences and upload a new resume later from the **Preferences** page.
3. In **Settings → Pages**, set the source to **GitHub Actions**. In **Settings → Actions → General**, allow the workflow to read and write repository permissions.
4. Run **Actions → JobLoop agent → Run workflow** once. This creates the `state` branch and the issue labels, runs the first search and publishes the site at `https://<your-user>.github.io/<your-repo>/`.
5. From then on it runs every day at 09:00 IST. Use the site buttons to search by hand, pause, edit preferences or upload a resume.

### Labels used by the site buttons

`run-agent`, `pause-agent`, `resume-agent`, `agent-paused`, `update-preferences`, `upload-resume`, `add-job`. The workflow creates any that are missing.

To try the hosted build locally:

```bash
VITE_STATIC=1 VITE_BASE=/jobloop/ VITE_GITHUB_REPO=theanirbanpanda/jobloop npm run build
npm run export:static
# serve dist/web under the /jobloop/ path to preview
```

## What the agent does in one run

1. Fetches jobs from Indian job boards by default: **LinkedIn Jobs**, **Naukri**, **Indeed** (through web search), **Foundit**, **Instahyre**, **Internshala**, **Shine**, **Cutshort**, **Apna** and **Workable**. It also scans company career sites: Greenhouse (groww, slice, Razorpay), Lever (meesho, zeta, cred, Paytm), Ashby (atlan, navi, bolna), SmartRecruiters (Freshworks, Bosch), Workday (Salesforce) and the career pages listed in settings (Razorpay, Freshworks, Paytm, PhonePe). For each career page it follows links to applicant systems it finds and reads schema.org JobPosting data from the page. A headless browser also runs web searches (Yahoo, then Brave) for company career pages and Indeed postings. JobLoop is built for India: it keeps roles located in India and remote roles open worldwide, and drops everything else. The global remote feeds (Remotive, Arbeitnow, Remote OK, Jobicy) are off by default. The hosted showcase turns them on to find fully remote roles and internships from other countries.
   - **Naukri:** JobLoop reads Naukri's public sitemaps. The job pages do not show their description to automated clients, so Naukri cards use the title, company, location and experience range from the job link. Open the card to read the full posting.
   - **Indeed:** Indeed blocks direct automated access, so JobLoop finds Indeed postings through web search results only. Results vary with the search engine.
   - **Limits:** search engines can rate-limit automated queries. When that happens the run uses the other sources. For a specific hidden posting, use **Add a job link**.
2. Expands short titles (APM → Associate Product Manager) for every search. Opens the full posting on LinkedIn and Shine for the most relevant cards; other sources use the description from their API or job page, so the score uses the real description and experience line.
3. Filters by title, location, work arrangement, excluded companies and excluded keywords. It also drops roles that ask for more years than you have (more than your total experience + 1 year) and, if you are switching fields (relevant experience under 2 years), senior, lead and head roles.
4. Merges the same role posted on several sites (same company, similar title, same city) and keeps one copy with the best score.
5. Scores the rest against your resume (0–100). Thin postings with very little text cannot score high on one keyword alone.
6. Stores relevant roles with the reasons for the score and the gaps it found.
7. Prepares application drafts for roles at or above your minimum score on supported forms, up to your per-run limit. Each draft waits for your OK. JobLoop never sends anything by itself. Portal roles (LinkedIn, Naukri, Indeed, Foundit, Instahyre, Internshala, Shine, Cutshort, Apna, Workable and company career pages outside Greenhouse, Lever and Ashby) are never queued: open them from Matches and press **Mark applied** after you submit.
8. When you approve a draft, JobLoop opens a real Chromium browser, fills the form with your profile and resume, answers standard questions, uses the cover letter and submits. You can also open the job page and apply by hand.
9. Checks for a confirmation, then saves the status, confirmation text, confirmation link and a screenshot to the application record. If anything is unclear, it stops and marks the item **Needs review**.
10. Writes a log for every step. One run is processed at a time; a second request is refused until the first finishes.

## Supported application forms

| Site | Fill and submit after your OK | Notes |
| --- | --- | --- |
| Greenhouse (`job-boards.greenhouse.io`, `boards.greenhouse.io`) | Yes | Standard fields, resume upload, custom questions from the board API, EEO questions declined. |
| Lever (`jobs.lever.co`) | Yes | Standard fields, resume upload, links, custom questions. |
| Ashby (`jobs.ashbyhq.com`) | Yes | Standard fields, resume upload, cover letter, yes/no and custom questions. |
| Any other company site | No | Shown as **Company site**. Open it, apply by hand, then press **Mark applied**. |
| LinkedIn Jobs, Naukri, Indeed, Foundit, Instahyre, Internshala, Shine, Cutshort, Apna, Workable, SmartRecruiters, Workday | No | These portals need your login or use their own forms, so JobLoop finds and scores the roles. Open the job, apply on the portal, then press **Mark applied**. |

Limits and safety rules:

- **CAPTCHA or bot check:** JobLoop never tries to bypass it. The application moves to **Needs review** with a screenshot. Open the job page and finish it by hand.
- **Unknown required questions:** JobLoop stops and asks you. You answer on the Applications page; the answers are saved to your saved answers and reused. JobLoop only answers questions it can support from your profile, resume or answer bank. It skips legal, demographic, disability, veteran and salary-history questions.
- **No AI key needed:** matching, cover letters and form filling work with a local model. An optional OpenAI-compatible AI can add a second opinion on scores, tailor cover letters and answer non-sensitive free-text questions. It never invents facts.
- **Double-submit guard:** an application interrupted by a crash or shutdown is marked **Needs review** after restart, not retried automatically. Check the job page first, then press Retry.
- A job is fingerprinted by source and job ID, so the same role is never queued twice. An application you already submitted is never sent again.

## Settings

- **Profile & resume:** contact details used on forms, work authorization, notice period, expected salary, links. Upload a PDF, DOCX or TXT resume; earlier versions are kept.
- **Job search:** target roles, locations, work arrangement, minimum match score, per-run draft limit, job age limit, excluded companies and keywords.
- **Automation:** schedule time and time zone, hidden browser window, AI cover-letter tailoring. Automatic submission is removed.
- **Sources (defaults, no screen needed):** Indian boards LinkedIn Jobs, Naukri, Indeed (web search), Foundit, Instahyre, Internshala, Shine, Cutshort, Apna, Workable, the web search for company career pages, and company boards on Greenhouse, Lever, Ashby, SmartRecruiters and Workday are on by default. Company career pages to watch, SmartRecruiters companies and Workday boards can be edited on the hosted **Preferences** page. Naukri is read from its public sitemaps; Indeed is found through web search because it blocks direct automated access. Global remote feeds are off. Adzuna (India) is optional and needs a free API key.
- **AI:** enable, set base URL, model and API key. The key is hidden after saving and stays on this computer. Use **Test connection** after saving.
- **Answer bank:** questions and standard answers reused on every form. Answers you give on the Applications page are added here automatically.

## Environment variables

| Variable | Default | Use |
| --- | --- | --- |
| `PORT` | `8787` | Web server port. |
| `HOST` | `127.0.0.1` | Bind address. Keep loopback unless you know what you are doing. |
| `JOBLOOP_DATA_DIR` | `./data` | Put the database, resumes and screenshots somewhere else. |
| `LLM_API_KEY`, `LLM_BASE_URL`, `LLM_MODEL` | empty | Fallback AI settings when none are set in the UI. |
| `APPLY_HEADLESS` | `true` | Set `false` to show the browser window. |

## Demo data and previews

`npm run seed:demo` fills a separate folder `./data-demo` with a sample profile, jobs, applications, runs and logs. It never touches `./data`.

```bash
npm run seed:demo
npm run build
JOBLOOP_DATA_DIR=./data-demo JOBLOOP_DEMO=1 npm start
```

`JOBLOOP_DEMO=1` turns off the scheduler so the sample data stays unchanged. Delete `data-demo` when you are done.

## Checks

```bash
npm run typecheck   # server and web TypeScript
npm test            # unit tests: scoring, helpers, database, recovery
npm run build       # production web build
```

## Project layout

```
server/        Express API, SQLite data layer, pipeline, scheduler, job sources, matcher, AI, form adapters
server/apply/  Playwright browser automation for Greenhouse, Lever and Ashby
shared/        Types and formatting shared by server and web
src/           React web app (Overview, Matches, Applications, Settings, Onboarding)
scripts/       Demo seed and macOS service scripts
tests/         Unit tests (node:test)
data/          Your ledger, resumes and screenshots (created on first run, ignored by git)
```

## Troubleshooting

- **"A run is already in progress":** wait for the current run to finish. The Overview page shows its status.
- **Sources show errors:** public job boards sometimes time out or rate-limit. A run still completes with the sources that answered; check the run log on the Overview page.
- **Lever or Ashby pauses on a security check:** the site's bot protection blocked the headless browser. Open the job page and submit by hand, or retry once.
- **Resume not readable:** scanned image PDFs have no text. Upload a text-based PDF, DOCX or TXT.
- **Forgot your AI key after saving:** it is hidden on purpose. Paste a new key to replace it.
