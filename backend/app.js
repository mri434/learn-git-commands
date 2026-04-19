const express = require('express');
const mysql = require('mysql2');
const cors = require('cors');
const dotenv = require('dotenv');

dotenv.config();

const app = express();
app.use(cors());
app.use(express.json());

const { MYSQL_HOST, MYSQL_USER, MYSQL_PASSWORD, MYSQL_DATABASE } = process.env;

if (!MYSQL_USER || !MYSQL_PASSWORD || !MYSQL_DATABASE) {
  console.error('Missing MySQL credentials: set MYSQL_USER, MYSQL_PASSWORD, and MYSQL_DATABASE in your .env');
  process.exit(1);
}

const db = mysql.createConnection({
  host: MYSQL_HOST || 'localhost',
  user: MYSQL_USER,
  password: MYSQL_PASSWORD,
  database: MYSQL_DATABASE,
  multipleStatements: false
});

db.connect(err => {
  if (err) {
    console.error('MySQL connection failed:', err.message);
    process.exit(1);
  }
  console.log('Connected to MySQL');
});

// ─────────────────────────────────────────────
//  HELPER: runs queries sequentially
// ─────────────────────────────────────────────
function runSequential(queries, res) {
  let i = 0;
  function next() {
    if (i >= queries.length) return res.json({ message: 'All tables created successfully' });
    db.query(queries[i++], (err) => {
      if (err) return res.status(500).json({ error: err.message });
      next();
    });
  }
  next();
}

// ─────────────────────────────────────────────
//  /init-db
// ─────────────────────────────────────────────
app.get('/init-db', (req, res) => {
  const queries = [
    `CREATE TABLE IF NOT EXISTS team (
      team_id  INT PRIMARY KEY AUTO_INCREMENT,
      name     VARCHAR(50) NOT NULL UNIQUE,
      coach    VARCHAR(50)
    )`,
    `CREATE TABLE IF NOT EXISTS season (
      season_id            INT PRIMARY KEY AUTO_INCREMENT,
      year                 INT NOT NULL UNIQUE,
      total_matches_played INT
    )`,
    `CREATE TABLE IF NOT EXISTS player (
      player_id   INT PRIMARY KEY AUTO_INCREMENT,
      player_name VARCHAR(50) NOT NULL,
      age         INT NOT NULL,
      role        VARCHAR(50) NOT NULL,
      is_cap      BOOLEAN NOT NULL DEFAULT FALSE,
      team_id     INT,
      FOREIGN KEY (team_id) REFERENCES team(team_id)
    )`,
    `CREATE TABLE IF NOT EXISTS matches (
      match_id  INT PRIMARY KEY AUTO_INCREMENT,
      date      DATE NOT NULL,
      venue     VARCHAR(100),
      season_id INT,
      team1_id  INT,
      team2_id  INT,
      FOREIGN KEY (season_id) REFERENCES season(season_id),
      FOREIGN KEY (team1_id)  REFERENCES team(team_id),
      FOREIGN KEY (team2_id)  REFERENCES team(team_id)
    )`,
    `CREATE TABLE IF NOT EXISTS performance (
      performance_id INT PRIMARY KEY AUTO_INCREMENT,
      runs           INT NOT NULL DEFAULT 0,
      balls_faced    INT NOT NULL DEFAULT 0,
      wickets        INT NOT NULL DEFAULT 0,
      player_id      INT,
      match_id       INT,
      FOREIGN KEY (player_id) REFERENCES player(player_id),
      FOREIGN KEY (match_id)  REFERENCES matches(match_id),
      UNIQUE KEY unique_player_match (player_id, match_id)
    )`
  ];

  runSequential(queries, res);
});

// ─────────────────────────────────────────────
//  INSERT ROUTES
// ─────────────────────────────────────────────

app.post('/add-player', (req, res) => {
  const { player_name, age, role, is_cap, team_id } = req.body;

  if (!player_name || age === undefined || !role || is_cap === undefined || !team_id) {
    return res.status(400).json({ error: 'Missing required fields: player_name, age, role, is_cap, team_id' });
  }

  const sql = `
    INSERT INTO player (player_name, age, role, is_cap, team_id)
    VALUES (?, ?, ?, ?, ?)
  `;

  db.query(sql, [player_name, age, role, is_cap, team_id], (err, result) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json({ message: 'Player added', player_id: result.insertId });
  });
});

// FIX: DELETE /remove-player/:id — new endpoint
app.delete('/remove-player/:id', (req, res) => {
  const player_id = parseInt(req.params.id);
  if (!player_id) return res.status(400).json({ error: 'Invalid player_id' });

  // Delete performances first to avoid FK constraint violations
  db.query('DELETE FROM performance WHERE player_id = ?', [player_id], (err) => {
    if (err) return res.status(500).json({ error: err.message });

    db.query('DELETE FROM player WHERE player_id = ?', [player_id], (err2, result) => {
      if (err2) return res.status(500).json({ error: err2.message });
      if (result.affectedRows === 0) return res.status(404).json({ error: 'Player not found' });
      res.json({ message: 'Player removed' });
    });
  });
});

app.post('/add-team', (req, res) => {
  const { name, coach } = req.body;
  if (!name) return res.status(400).json({ error: 'Team name is required' });

  db.query('INSERT INTO team (name, coach) VALUES (?, ?)', [name, coach || null], (err, result) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json({ message: 'Team added', team_id: result.insertId });
  });
});

app.post('/add-performance', (req, res) => {
  const { runs, balls_faced, wickets, player_id, match_id } = req.body;
  if (runs === undefined || balls_faced === undefined || wickets === undefined || !player_id || !match_id) {
    return res.status(400).json({ error: 'Missing required fields' });
  }

  const sql = `
    INSERT INTO performance (runs, balls_faced, wickets, player_id, match_id)
    VALUES (?, ?, ?, ?, ?)
  `;
  db.query(sql, [runs, balls_faced, wickets, player_id, match_id], (err, result) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json({ message: 'Performance recorded', performance_id: result.insertId });
  });
});

// ─────────────────────────────────────────────
//  BASIC FETCH
// ─────────────────────────────────────────────

app.get('/players', (req, res) => {
  db.query('SELECT * FROM player', (err, result) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(result);
  });
});

// FIX: /teams — new endpoint so frontend can show team list for reference
app.get('/teams', (req, res) => {
  db.query('SELECT * FROM team ORDER BY team_id', (err, result) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(result);
  });
});

// FIX: /player-team — now includes player_id so frontend can use it for remove
app.get('/player-team', (req, res) => {
  const sql = `
    SELECT p.player_id, p.player_name, p.role, p.age, p.is_cap, t.name AS team
    FROM player p
    JOIN team t ON p.team_id = t.team_id
  `;
  db.query(sql, (err, result) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(result);
  });
});

// ─────────────────────────────────────────────
//  COMPUTED QUERIES
// ─────────────────────────────────────────────

// FIX: was /best-player in frontend — correct endpoint is /top-player
app.get('/top-player', (req, res) => {
  const sql = `
    SELECT p.player_name, SUM(per.runs) AS total_runs
    FROM player p
    JOIN performance per ON p.player_id = per.player_id
    GROUP BY p.player_id
    ORDER BY total_runs DESC
    LIMIT 1
  `;
  db.query(sql, (err, result) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(result);
  });
});

app.get('/strike-rates', (req, res) => {
  const sql = `
    SELECT p.player_name,
           SUM(per.runs)        AS total_runs,
           SUM(per.balls_faced) AS total_balls,
           ROUND((SUM(per.runs) / NULLIF(SUM(per.balls_faced), 0)) * 100, 2) AS strike_rate
    FROM player p
    JOIN performance per ON p.player_id = per.player_id
    GROUP BY p.player_id
    ORDER BY strike_rate DESC
  `;
  db.query(sql, (err, result) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(result);
  });
});

app.get('/economy-rates', (req, res) => {
  const sql = `
    SELECT p.player_name,
           SUM(per.wickets)     AS total_wickets,
           ROUND(SUM(per.runs) / NULLIF(SUM(per.balls_faced) / 6, 0), 2) AS economy_rate
    FROM player p
    JOIN performance per ON p.player_id = per.player_id
    WHERE p.role IN ('Bowler', 'AllRounder')
    GROUP BY p.player_id
    ORDER BY economy_rate ASC
  `;
  db.query(sql, (err, result) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(result);
  });
});

app.get('/team-stats', (req, res) => {
  const sql = `
    SELECT t.name AS team,
           SUM(per.runs)    AS team_runs,
           SUM(per.wickets) AS team_wickets
    FROM team t
    JOIN player p        ON t.team_id   = p.team_id
    JOIN performance per ON p.player_id = per.player_id
    GROUP BY t.team_id
    ORDER BY team_runs DESC
  `;
  db.query(sql, (err, result) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(result);
  });
});

app.get('/matches-per-season', (req, res) => {
  const sql = `
    SELECT s.year, COUNT(m.match_id) AS total_matches
    FROM season s
    JOIN matches m ON s.season_id = m.season_id
    GROUP BY s.season_id
    ORDER BY s.year DESC
  `;
  db.query(sql, (err, result) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(result);
  });
});

app.get('/team-rankings', (req, res) => {
  const sql = `
    SELECT p.player_name,
           t.name AS team,
           SUM(per.runs) AS total_runs,
           RANK() OVER (PARTITION BY p.team_id ORDER BY SUM(per.runs) DESC) AS team_rank
    FROM player p
    JOIN performance per ON p.player_id = per.player_id
    JOIN team t           ON p.team_id   = t.team_id
    GROUP BY p.player_id, p.team_id, t.name
  `;
  db.query(sql, (err, result) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(result);
  });
});

app.get('/top-per-season', (req, res) => {
  const sql = `
    WITH season_runs AS (
      SELECT
        p.player_name,
        s.year AS season_year,
        SUM(per.runs) AS total_runs,
        RANK() OVER (PARTITION BY m.season_id ORDER BY SUM(per.runs) DESC) AS rnk
      FROM performance per
      JOIN player  p ON per.player_id = p.player_id
      JOIN matches m ON per.match_id  = m.match_id
      JOIN season  s ON m.season_id   = s.season_id
      GROUP BY p.player_id, m.season_id, s.year, p.player_name
    )
    SELECT player_name, season_year, total_runs
    FROM season_runs
    WHERE rnk = 1
    ORDER BY season_year DESC
  `;
  db.query(sql, (err, result) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(result);
  });
});

// ─────────────────────────────────────────────
//  Error-handling middleware — MUST be last
// ─────────────────────────────────────────────
app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(500).json({ error: 'Internal server error' });
});

app.listen(8080, () => {
  console.log('Server running on http://localhost:8080');
});