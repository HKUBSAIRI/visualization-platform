"""Portal accounts, sessions, durable quotas and privacy-conscious access logs."""
import hashlib
import hmac
import json
import secrets
import sqlite3
import time
from contextlib import contextmanager
from pathlib import Path


class Denied(Exception):
    def __init__(self, code, status=429):
        self.code, self.status = code, status


class Security:
    def __init__(self, path):
        self.path = str(path)
        Path(self.path).parent.mkdir(parents=True, exist_ok=True)
        with self.connection() as db:
            db.executescript('''
              PRAGMA journal_mode=WAL;
              CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);
              CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,email TEXT UNIQUE NOT NULL,
                password TEXT NOT NULL,plan TEXT NOT NULL DEFAULT 'free',paid_until REAL,
                disabled INTEGER NOT NULL DEFAULT 0,created REAL NOT NULL,last_login REAL);
              CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,user_id TEXT NOT NULL,expires REAL NOT NULL);
              CREATE TABLE IF NOT EXISTS rate(key TEXT NOT NULL,bucket INTEGER NOT NULL,n INTEGER NOT NULL,expires REAL NOT NULL,
                PRIMARY KEY(key,bucket));
              CREATE TABLE IF NOT EXISTS usage(user_id TEXT NOT NULL,day INTEGER NOT NULL,company TEXT NOT NULL,
                year INTEGER NOT NULL,metric TEXT NOT NULL,PRIMARY KEY(user_id,day,company,year,metric));
              CREATE TABLE IF NOT EXISTS access(id INTEGER PRIMARY KEY,at REAL NOT NULL,user_id TEXT,
                client TEXT NOT NULL,route TEXT NOT NULL,status INTEGER NOT NULL,code TEXT,
                company TEXT,year INTEGER,fields TEXT,duration_ms INTEGER);
              CREATE INDEX IF NOT EXISTS access_at ON access(at);
            ''')
            db.execute('INSERT OR IGNORE INTO settings VALUES (?,?)', ('log_salt', secrets.token_hex(32)))
            self.salt = db.execute('SELECT value FROM settings WHERE key=?', ('log_salt',)).fetchone()[0]

    @contextmanager
    def connection(self):
        db = sqlite3.connect(self.path, timeout=10)
        db.row_factory = sqlite3.Row
        try:
            with db:
                yield db
        finally:
            db.close()

    def client_id(self, ip):
        return hmac.new(self.salt.encode(), ip.encode(), hashlib.sha256).hexdigest()[:32]

    def rate(self, key, maximum=60, seconds=60):
        # Fixed, server-owned keys; no user-provided cookie is trusted as identity.
        bucket = int(time.time()) // seconds
        with self.connection() as db:
            db.execute('BEGIN IMMEDIATE')
            db.execute('INSERT INTO rate VALUES (?,?,1,?) ON CONFLICT(key,bucket) DO UPDATE SET n=n+1', (key, bucket, time.time()+seconds*2))
            count = db.execute('SELECT n FROM rate WHERE key=? AND bucket=?', (key, bucket)).fetchone()[0]
        if count > maximum:
            raise Denied('rate_limited')

    @staticmethod
    def hash_password(password, salt=None):
        salt = salt or secrets.token_hex(16)
        digest = hashlib.scrypt(password.encode(), salt=bytes.fromhex(salt), n=16384, r=8, p=1).hex()
        return salt + ':' + digest

    def register(self, email, password):
        uid = secrets.token_hex(16)
        hashed = self.hash_password(password)
        try:
            with self.connection() as db:
                db.execute('INSERT INTO users(id,email,password,created) VALUES (?,?,?,?)', (uid, email, hashed, time.time()))
        except sqlite3.IntegrityError:
            raise Denied('registration_unavailable', 409)
        return uid

    def login(self, email, password):
        with self.connection() as db:
            row = db.execute('SELECT * FROM users WHERE email=?', (email,)).fetchone()
        stored = row['password'] if row else '00' * 16 + ':' + '00' * 64
        actual = self.hash_password(password, stored.split(':')[0])
        if not hmac.compare_digest(actual, stored) or not row or row['disabled']:
            raise Denied('invalid_login', 401)
        with self.connection() as db:
            db.execute('UPDATE users SET last_login=? WHERE id=?', (time.time(), row['id']))
        return row['id']

    def session(self, uid):
        token = secrets.token_urlsafe(48)
        with self.connection() as db:
            db.execute('DELETE FROM sessions WHERE expires<?', (time.time(),))
            db.execute('INSERT INTO sessions VALUES (?,?,?)', (hashlib.sha256(token.encode()).hexdigest(), uid, time.time()+28800))
        return token

    def user(self, token):
        if not token or len(token) > 200:
            return None
        with self.connection() as db:
            row = db.execute('SELECT u.id,u.email,u.plan,u.paid_until,u.disabled FROM users u JOIN sessions s '
                'ON s.user_id=u.id WHERE s.token=? AND s.expires>?',
                (hashlib.sha256(token.encode()).hexdigest(), time.time())).fetchone()
        if not row or row['disabled']:
            return None
        user = dict(row)
        if user['plan'] == 'paid' and (user['paid_until'] or 0) <= time.time():
            user['plan'] = 'free'
        return user

    def logout(self, token):
        with self.connection() as db:
            db.execute('DELETE FROM sessions WHERE token=?', (hashlib.sha256(token.encode()).hexdigest(),))

    def consume(self, user, code, year, fields):
        """Atomically count unique data cells across requests; no cookie/language resets."""
        day = int(time.time()) // 86400
        paid = user['plan'] == 'paid'
        with self.connection() as db:
            db.execute('BEGIN IMMEDIATE')
            for field in sorted(set(fields)):
                db.execute('INSERT OR IGNORE INTO usage VALUES (?,?,?,?,?)', (user['id'], day, code, year, field))
            companies, cells = db.execute('SELECT count(DISTINCT company),count(*) FROM usage WHERE user_id=? AND day=?', (user['id'], day)).fetchone()
            rolling = db.execute('SELECT count(*) FROM usage WHERE user_id=? AND day>=?', (user['id'], day-29)).fetchone()[0]
            if companies > (1000 if paid else 3) or cells > (3000 if paid else 80) or rolling > (30000 if paid else 800):
                raise Denied('quota_exceeded')  # transaction rolls back

    def audit(self, **event):
        with self.connection() as db:
            db.execute('INSERT INTO access(at,user_id,client,route,status,code,company,year,fields,duration_ms) '
                'VALUES (?,?,?,?,?,?,?,?,?,?)', (time.time(),event.get('uid'),event['client'],event['route'],
                event['status'],event.get('code'),event.get('company'),event.get('year'),
                json.dumps(event.get('fields', [])),event.get('duration_ms',0)))
            # Bounded retention; no payloads, passwords, tokens or source documents in logs.
            db.execute('DELETE FROM access WHERE at<?', (time.time()-90*86400,))
            db.execute('DELETE FROM rate WHERE expires<?', (time.time(),))
            db.execute('DELETE FROM usage WHERE day<?', (int(time.time())//86400-60,))
