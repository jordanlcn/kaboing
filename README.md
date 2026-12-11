# Kaboing — Five9 Product Knowledge Challenge

Live multiplayer quiz built from the "Five9 Advanced Product Knowledge Challenge" PDF
(20 questions, answer key in `questions.json`, 30 seconds each, faster correct answers score more, streak bonus after 3 in a row).

- **Host** opens `/host`, clicks *Create game*, shows the PIN on a big screen.
- **Players** open the site root `/`, enter the PIN and a nickname.

## Run locally
    npm install
    npm start        # http://localhost:3000
    npm test         # simulated 2-player game

## Deploy on Render
1. Push this repo to GitHub.
2. Render dashboard → New → Blueprint (uses `render.yaml`) or New → Web Service (build `npm install`, start `node server.js`).
3. Optional: set `HOST_KEY` so only people with the key can create games. `QUESTION_SECONDS` changes the timer.

Game state is in memory: a Render restart/free-tier spin-down ends live games. Use a single instance.
