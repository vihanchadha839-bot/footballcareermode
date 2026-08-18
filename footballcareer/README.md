# Floodlights: Prem Career Mode

A multiplayer Premier League career mode you host online and play with friends in the browser.

## What you can do

- Everyone picks a different Prem club. Clubs nobody picks are run by the AI.
- Realistic transfer budgets (City get around £180m, Burnley get £40m, and so on).
- Around 950 real players across the Prem, La Liga, Serie A, Bundesliga, Ligue 1, Portugal, Holland, Saudi, MLS and more, with ratings and market values.
- Sign players from any club in the world. AI clubs accept, decline, or counter your bids.
- Bid for your friends' players. They get the offer in their inbox and can accept, decline, or counter, and you can counter back. Full haggling.
- Transfer list your players to attract bids from abroad.
- A full 38 game season against all 20 Prem clubs, human and AI. The host sims each matchweek and everyone sees results live.
- Set your tactic (attacking, balanced, defensive) before each week.
- End of season prize money, player ageing, young players improving, and a fresh season starts automatically.

## Run it locally

```
npm install
npm start
```

Open http://localhost:3000

## Deploy to Render (free)

1. Put this folder in a GitHub repo (upload the files on github.com, or push with git). Do not upload node_modules.
2. Go to render.com, sign in, and click New, then Web Service.
3. Connect the repo.
4. Settings:
   - Runtime: Node
   - Build command: `npm install`
   - Start command: `npm start`
   - Instance type: Free
5. Click Create Web Service. After a minute you get a link like `https://yourgame.onrender.com`.
6. Send the link to your friends. One person creates a game and shares the 4 letter code, everyone else joins with it.

Notes for the free tier:

- The free instance goes to sleep after 15 minutes with no traffic. First load after that takes about 30 seconds.
- The free disk is wiped when the service restarts, so a very long running save can be lost after a redeploy or a sleep cycle. Games save fine while you play in a session. If you want saves that survive forever, add a Render Disk (paid) or just play a season in one sitting, which takes maybe 20 minutes.

## How to play

1. One person creates the game and shares the code.
2. Everyone joins, types a manager name, and picks a club.
3. Do your transfers in the market tab. Values are shown, and clubs usually want a bit more than the value, more for stars and kids.
4. Host presses Start the season, then sims matchweeks one at a time. Do transfers between weeks, haggle with each other in the Offers tab.
5. Top of the table after week 38 takes the title. Prize money drops in and the next season kicks off.

Tips:

- Superstars (rated 85+) can refuse to join smaller clubs even when the fee is agreed.
- You can't sell if it takes your squad below 13 players.
- Listing a player brings bids from foreign AI clubs within a matchweek or two, usually around his value.
