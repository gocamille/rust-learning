#!/usr/bin/env node

/**
 * Migration script: Convert state.md to state.json
 *
 * Run this once to migrate from the old markdown format to the new JSON format.
 *
 * Usage: node scripts/migrate-state.js
 */

import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';

const RUST_LEARNING_DIR = process.env.RUST_LEARNING_DIR || path.join(os.homedir(), 'rust-learning');
const STATE_MD = path.join(RUST_LEARNING_DIR, 'state.md');
const STATE_JSON = path.join(RUST_LEARNING_DIR, 'state.json');

function slugify(text) {
  return text
    .toLowerCase()
    .replace(/[^\w\s-]/g, '')
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-')
    .trim()
    .replace(/^-+|-+$/g, '');
}

function parseMarkdownState(content) {
  const lines = content.split('\n');

  const state = {
    version: 1,
    lastUpdated: new Date().toISOString().split('T')[0],
    concepts: [],
    misconceptions: [],
    flashcards: [],
    codebasesStudied: [],
    sessionLog: [],
  };

  let currentSection = '';
  let currentConcept = null;

  for (const line of lines) {
    // Track section
    if (line.startsWith('## ')) {
      currentSection = line.substring(3).trim();
      continue;
    }

    // Parse last updated
    if (line.startsWith('Last updated:')) {
      const date = line.substring(13).trim();
      if (/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        state.lastUpdated = date;
      }
      continue;
    }

    // Parse concepts
    if (currentSection === 'Concepts') {
      if (line.startsWith('### ')) {
        // Save previous concept
        if (currentConcept && currentConcept.name) {
          currentConcept.id = slugify(currentConcept.name);
          state.concepts.push(currentConcept);
        }

        currentConcept = {
          id: '',
          name: line.substring(4).trim(),
          mastery: 'not-started',
          firstSeen: null,
          lastReviewed: null,
          timesReviewed: 0,
          reviewDue: null,
          notes: '',
        };
      } else if (currentConcept && line.startsWith('- **')) {
        const match = line.match(/^- \*\*(.+?)\*\*:\s*(.*)$/);
        if (match) {
          const [, key, value] = match;
          const cleanValue = value.trim() === '—' || value.trim() === '' ? null : value.trim();

          switch (key.toLowerCase()) {
            case 'mastery':
              currentConcept.mastery = cleanValue || 'not-started';
              break;
            case 'blocked by':
              if (cleanValue) {
                currentConcept.blockedBy = slugify(cleanValue);
              }
              break;
            case 'first seen':
              currentConcept.firstSeen = cleanValue;
              break;
            case 'last reviewed':
              currentConcept.lastReviewed = cleanValue;
              break;
            case 'times reviewed':
              currentConcept.timesReviewed = parseInt(cleanValue || '0', 10) || 0;
              break;
            case 'review due':
              currentConcept.reviewDue = cleanValue;
              break;
            case 'notes':
              currentConcept.notes = cleanValue || '';
              break;
          }
        }
      }
    }

    // Parse session log entries
    if (currentSection === 'Session Log') {
      if (line.startsWith('- ')) {
        state.sessionLog.push(line.substring(2).trim());
      }
    }
  }

  // Save last concept
  if (currentConcept && currentConcept.name) {
    currentConcept.id = slugify(currentConcept.name);
    state.concepts.push(currentConcept);
  }

  return state;
}

function main() {
  console.log('Rust Learning State Migration');
  console.log('==============================');
  console.log();

  // Check if state.md exists
  if (!fs.existsSync(STATE_MD)) {
    console.log('No state.md found at:', STATE_MD);
    console.log('Nothing to migrate.');
    return;
  }

  // Check if state.json already exists
  if (fs.existsSync(STATE_JSON)) {
    console.log('state.json already exists at:', STATE_JSON);
    console.log('Backing up existing state.json...');
    const backupPath = STATE_JSON + '.backup.' + Date.now();
    fs.copyFileSync(STATE_JSON, backupPath);
    console.log('Backup created:', backupPath);
  }

  // Read and parse state.md
  console.log('Reading state.md...');
  const markdown = fs.readFileSync(STATE_MD, 'utf-8');

  console.log('Parsing markdown...');
  const state = parseMarkdownState(markdown);

  // Write state.json
  console.log('Writing state.json...');
  fs.writeFileSync(STATE_JSON, JSON.stringify(state, null, 2), 'utf-8');

  // Backup original state.md
  const mdBackupPath = STATE_MD + '.backup.' + Date.now();
  fs.copyFileSync(STATE_MD, mdBackupPath);
  console.log('Original state.md backed up to:', mdBackupPath);

  console.log();
  console.log('Migration complete!');
  console.log();
  console.log('Summary:');
  console.log('  - Concepts:', state.concepts.length);
  console.log('  - Flashcards:', state.flashcards.length);
  console.log('  - Session logs:', state.sessionLog.length);
  console.log();
  console.log('New state file:', STATE_JSON);
}

main();
