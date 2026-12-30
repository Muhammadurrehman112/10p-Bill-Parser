# Bill Helpdesk Assistant

Reads K-Electric, LESCO and IESCO electricity bills, checks whether the printed numbers agree, answers customers' questions and drafts replies.

## Setup

Requires **Node.js 24** (22 or later should work). Exact dependency versions are in `package.json` and `package-lock.json`.

```
npm ci
cp .env.example .env
npm run setup
```

**The AI model isn't in this repository.** `npm run setup` downloads it, with the llama.cpp program that runs it, into `models/`, which git ignores. `models.json` pins the exact versions and checksums. If the download is interrupted, run the command again and it continues.

| `MODEL_NAME` | Download | Notes |
| --- | --- | --- |
| `qwen3.5-4b` (default) | 3.4 GB | 16 GB of memory recommended |
| `qwen3.5-9b` | 6.6 GB | 32 GB of memory recommended |

To switch models, change `MODEL_NAME` in `.env` and run setup again.

**Windows:** the model runtime needs the Microsoft Visual C++ runtime. Setup says so if it's missing. To install it: `winget install Microsoft.VCRedist.2015+.x64`

**Platforms:** setup supports Windows, Linux and Apple silicon Macs. It has been run only on Windows x64.

**GPU:** no code or settings need changing. The llama.cpp build that setup downloads supports NVIDIA, AMD and Intel GPUs through Vulkan on Windows and Linux, and the built-in GPU through Metal on Apple silicon. It needs an up-to-date graphics driver, and about 6 GB of graphics memory is recommended for the default model (an estimate). Without a usable GPU, the model runs on the processor, which is slower. Only Intel integrated graphics has been tested. To see which GPUs are detected on Windows, run this after setup:

```
.\models\llama.cpp-b13793\llama-server.exe --list-devices
```

## Start the app

```
npm run build
npm start
```

Open http://localhost:3000. The app listens only on this computer, because it has no login.

1. Upload one or more bill images. Each becomes a case in the list, with its status.
2. Open a case to see the bill check and the details that were read, beside the bill image.
3. Open **Questions and reply**, type the customer's question, then choose **Draft a reply** to get a message to edit and copy.

## Generate the CSV files

```
npm run generate -- --bills ../../test/bills --templates ../../test/csv --out ../output
```

`--bills` is a folder of images, and `--templates` is a folder with the supplied `level1.csv` and `level2.csv`. Change the paths if your folders are elsewhere. If any row fails, nothing is written and the failures are listed.

With the local model this can take a couple of hours. Model replies are saved in `data/csv-cache/`, so if it's interrupted, run the same command to continue. Add `--fresh` to ignore saved replies and read everything again.

## Tests

```
npm test
npm run typecheck
```

Tests use a fake model, so they need no API key and send nothing.

## AI usage

- **Model used by the solution:** Qwen3.5 4B (Apache-2.0, Q4_K_M build by Unsloth), a vision model run locally with llama.cpp. Qwen3.5 9B is a supported alternative.
- **APIs and hosted services:** none by default. The code can also use Anthropic, OpenAI, Gemini or Grok if `MODEL_PROVIDER` and `API_KEY` are set.
- **OCR and other AI services:** none.
- **AI tools used to write the code:** Claude Code (Claude Opus 5.6).

## Where data goes

With the default settings, bills and answers stay on this computer. Setup needs the internet, but the app doesn't. If you choose a hosted provider, bill images and extracted data are sent to it. Uploaded bills and answers are saved in `data/`, which git ignores. Deleting a case removes its files.

## Design decisions

1. **The model copies and code interprets.** The model identifies the layout, then fills in a short form with a box for each printed label (`src/lib/forms.ts`). Code decides what is a charge, tax or total. Code handles dates, commas, `CR` credits and subsidy signs (`src/lib/parse.ts`, `normalize.ts`).
2. **One second look.** If values don't agree or are missing, the model reads only the doubtful boxes again, once, from larger and higher-contrast pictures. It isn't shown its first answer, because it tends to repeat it. Printed values are never changed to make the totals agree.
3. **Code calculates and concludes.** `src/lib/facts.ts` works out the figures and `summaries.ts` states the conclusion for common topics. In a short first request, the model only picks the topic of each question. If code has the answer, it is used word for word. The model writes the answer to anything else, such as "why" and "what if" questions. Code also turns an answer into a draft reply, so it appears at once and its figures can't change.
4. **Answers are checked.** Each number in an answer must trace to the bill or to arithmetic that code has evaluated. Otherwise the answer is redone once, then shown with a warning.
5. **One path.** The app and the CSV command call the same `extractBill` and `answerQuestions`. The app's instant answers (`quick.ts`) come from the same code, without waiting for the model.
6. **Visible progress.** The local model takes minutes, so bills and questions wait in one queue (`jobs.ts`), and the app shows each step, the time left and the values found so far. The case list marks questions in the queue and answers nobody has opened yet.

### How ambiguous cases are read

- **Combined layouts (LESCO, IESCO):** Total Electricity Charges is an `energy` line, Subsidies is a negative `subsidy` line, and Net Electricity Charges is `total_charges`. Total FPA is printed outside that section, so it isn't a charge line.
- **Several meter rows (such as peak and off-peak):** Level 1 reports the first consumption row's readings as printed. The units check adds all consumption rows.
- **"Last 12 months":** the 12 months before the bill month. Where including this month matters, both are available to the answer.

## Known limitations

- Accuracy depends on the chosen model and the photo quality. Small local models misread more digits than large hosted ones. Staff should review flagged cases.
- With the local model, a bill takes about 3 to 7 minutes to read on a laptop with integrated graphics, and a question that needs the model takes 15 to 60 seconds. A dedicated GPU should reduce these times, with no code changes, but this hasn't been measured. Without any usable GPU, expect longer times.
- A digit damaged by a crease can be misread. The bill check flags it when the totals no longer agree.
- The number check confirms that a figure exists in the bill data, not that it was used in the right sentence.
- K-Electric bills print only three months of payments, so 12-month payment and budget answers are partial or estimated.
- Cases are stored as local files for one helpdesk computer. Unsent questions and draft replies aren't saved, so closing or refreshing the page clears them.
