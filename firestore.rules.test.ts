import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
const blueprintPath = path.resolve(process.cwd(), 'firebase-blueprint.json');

test('firestore.rules enforces global default deny and all blueprint collections', () => {
  const rules = fs.readFileSync(rulesPath, 'utf8');
  const blueprint = JSON.parse(fs.readFileSync(blueprintPath, 'utf8'));

  assert.match(rules, /rules_version = '2';/);
  assert.match(rules, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;\s*\}/);

  for (const collectionPath of Object.keys(blueprint.firestore)) {
    const segments = collectionPath.split('/').filter(Boolean);
    const leaf = segments[segments.length - 2];
    assert.ok(rules.includes(`match /${leaf}/`), `Missing match block for ${collectionPath}`);
  }
});

test('Dirty Dozen security invariants are encoded in firestore.rules', () => {
  const rules = fs.readFileSync(rulesPath, 'utf8');

  // 1-2: Unauthenticated & unverified email writes blocked
  assert.match(rules, /request\.auth\.token\.email_verified == true/);
  // 3: Owner identity matching enforced inside validation helpers
  assert.match(rules, /data\.ownerId == request\.auth\.uid/);
  // 4: Shadow / ghost field injection blocked via hasAll + hasOnly
  assert.match(rules, /data\.keys\(\)\.hasAll/);
  assert.match(rules, /data\.keys\(\)\.hasOnly/);
  // 5: Split collection PII isolation
  assert.match(rules, /match \/private\/\{docId\}/);
  assert.match(rules, /allow list: if false;/);
  // 6: Path ID poisoning guard
  assert.match(rules, /id\.matches\('\^\[a-zA-Z0-9_\\\\-\]\+\$'\)/);
  // 7: Owner and createdAt immutability on update
  assert.match(rules, /incoming\(\)\.ownerId == existing\(\)\.ownerId/);
  assert.match(rules, /incoming\(\)\.createdAt == existing\(\)\.createdAt/);
  // 8: Server timestamp integrity
  assert.match(rules, /incoming\(\)\.createdAt == request\.time/);
  assert.match(rules, /incoming\(\)\.updatedAt == request\.time/);
  // 9: Value poisoning guard — validation helper wraps every update
  assert.match(rules, /allow update: if isVerifiedUser\(\)\s*&& isValidStudioProject\(incoming\(\)\)/);
  assert.match(rules, /allow update: if isVerifiedUser\(\)\s*&& isValidVoicePreset\(incoming\(\)\)/);
  // 10: Bounded tag arrays
  assert.match(rules, /tags\.size\(\) <= 10/);
  // 11: Referential integrity for audio history
  assert.match(rules, /exists\(\/databases\/\$\(database\)\/documents\/projects\/\$\(incoming\(\)\.projectId\)\)/);
  // 12: Secure list queries checking resource.data.ownerId
  assert.match(rules, /allow list: if isSignedIn\(\) && resource\.data\.ownerId == request\.auth\.uid;/);
});
