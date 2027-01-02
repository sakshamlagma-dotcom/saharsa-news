import test from 'node:test';
import assert from 'node:assert/strict';
import { MongoClient } from 'mongodb';
import worker from '../src/index.js';

class MemoryCollection {
  rows = [];

  async createIndex() {}

  async estimatedDocumentCount() {
    return this.rows.length;
  }

  async findOne(query) {
    const row = this.rows.find(row => Object.entries(query).every(([key, value]) => {
      if (value && typeof value === 'object' && '$gt' in value) return row[key] > value.$gt;
      return row[key] === value;
    }));
    return row ? structuredClone(row) : null;
  }

  async insertOne(document) {
    if (this.rows.some(row => row._id === document._id)) {
      throw Object.assign(new Error('duplicate key'), { code: 11000 });
    }
    this.rows.push(structuredClone(document));
    return { insertedId: document._id };
  }

  async findOneAndUpdate(query, update) {
    const row = this.rows.find(candidate => Object.entries(query).every(([key, value]) => candidate[key] === value));
    if (!row) return null;
    Object.assign(row, structuredClone(update.$set || {}));
    return structuredClone(row);
  }
}

test('concurrent Worker first-admin setup creates only one SUPER_ADMIN', async () => {
  const collections = new Map();
  const db = {
    collection(name) {
      if (!collections.has(name)) collections.set(name, new MemoryCollection());
      return collections.get(name);
    }
  };
  const originalConnect = MongoClient.prototype.connect;
  const originalDb = MongoClient.prototype.db;
  const originalClose = MongoClient.prototype.close;
  MongoClient.prototype.connect = async function () { return this; };
  MongoClient.prototype.db = () => db;
  MongoClient.prototype.close = async () => {};

  try {
    const env = { MONGODB_URI: 'mongodb://worker-test.invalid/saharsa_news' };
    const setup = (email, password) => worker.fetch(new Request('https://api.example.test/api/auth/setup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password })
    }), env, {});
    const responses = await Promise.all([
      setup('first-admin@example.test', 'strong-test-password-123'),
      setup('second-admin@example.test', 'another-strong-password-123')
    ]);

    assert.deepEqual(responses.map(response => response.status).sort(), [201, 409]);
    assert.equal(collections.get('users').rows.length, 1);
    assert.equal(collections.get('users').rows[0].role, 'SUPER_ADMIN');
  } finally {
    MongoClient.prototype.connect = originalConnect;
    MongoClient.prototype.db = originalDb;
    MongoClient.prototype.close = originalClose;
  }
});

test('concurrent Worker article status changes use compare-and-set semantics', async () => {
  const collections = new Map();
  const db = {
    collection(name) {
      if (!collections.has(name)) collections.set(name, new MemoryCollection());
      return collections.get(name);
    }
  };
  const originalConnect = MongoClient.prototype.connect;
  const originalDb = MongoClient.prototype.db;
  const originalClose = MongoClient.prototype.close;
  MongoClient.prototype.connect = async function () { return this; };
  MongoClient.prototype.db = () => db;
  MongoClient.prototype.close = async () => {};

  try {
    const env = { MONGODB_URI: 'mongodb://worker-status-test.invalid/saharsa_news' };
    const setup = await worker.fetch(new Request('https://api.example.test/api/auth/setup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'admin@example.test', password: 'strong-test-password-123' })
    }), env, {});
    assert.equal(setup.status, 201);
    const cookie = setup.headers.get('set-cookie').split(';', 1)[0];
    await db.collection('articles').insertOne({
      _id: 'concurrent-status-test', title: 'सहरसा विद्यालय की खबर',
      body: 'स्रोत से प्राप्त विद्यालय की खबर का सत्यापन किया जा रहा है।',
      status: 'PENDING_REVIEW', verified: false
    });
    const articles = db.collection('articles');
    const findArticle = articles.findOne.bind(articles);
    let statusReads = 0;
    let releaseStatusReads;
    const bothStatusReads = new Promise(resolve => { releaseStatusReads = resolve; });
    articles.findOne = async query => {
      const article = await findArticle(query);
      if (query._id === 'concurrent-status-test') {
        statusReads++;
        if (statusReads === 2) releaseStatusReads();
        await bothStatusReads;
      }
      return article;
    };

    const updateStatus = status => worker.fetch(new Request('https://api.example.test/api/articles/concurrent-status-test/status', {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ status })
    }), env, {});
    const responses = await Promise.all([updateStatus('VERIFIED'), updateStatus('REJECTED')]);

    assert.deepEqual(responses.map(response => response.status).sort(), [200, 409]);
    assert.notEqual((await db.collection('articles').findOne({ _id: 'concurrent-status-test' })).status, 'PENDING_REVIEW');
  } finally {
    MongoClient.prototype.connect = originalConnect;
    MongoClient.prototype.db = originalDb;
    MongoClient.prototype.close = originalClose;
  }
});
