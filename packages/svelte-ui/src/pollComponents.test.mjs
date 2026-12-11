import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { compile } from 'svelte/compiler';
import { render } from 'svelte/server';

async function component(file) {
  const source = readFileSync(new URL(file, import.meta.url), 'utf8');
  const { js, warnings } = compile(source, { filename: file, generate: 'server' });
  assert.deepEqual(warnings, []);
  const code = js.code.replace(
    /['"]svelte\/internal\/server['"]/g,
    JSON.stringify(import.meta.resolve('svelte/internal/server')),
  );
  return (await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`)).default;
}

const samplePoll = {
  id: '1'.repeat(64),
  pollType: 'singlechoice',
  endsAt: null,
  options: [
    { id: 'a', label: 'Nostr' },
    { id: 'b', label: 'Hashtree' },
  ],
};

const sampleTally = {
  totalVoters: 4,
  totalVotes: 4,
  closed: false,
  options: [
    { id: 'a', label: 'Nostr', count: 3, percentage: 75, selectedByViewer: true },
    { id: 'b', label: 'Hashtree', count: 1, percentage: 25, selectedByViewer: false },
  ],
  viewerOptionIds: ['a'],
  viewerVoted: true,
  winningOptionIds: ['a'],
};

test('PollCard renders interactive options when viewer can vote and has not voted', async () => {
  const PollCard = await component('PollCard.svelte');
  const html = render(PollCard, {
    props: {
      poll: samplePoll,
      tally: {
        ...sampleTally,
        viewerOptionIds: [],
        viewerVoted: false,
        options: sampleTally.options.map((o) => ({ ...o, selectedByViewer: false })),
      },
      canVote: true,
      onVote: () => {},
    },
  }).body;
  assert.match(html, /data-poll-mode="vote"/);
  assert.match(html, /Nostr/);
  assert.match(html, /Hashtree/);
  assert.match(html, /4 votes/);
  assert.match(html, /Results/);
});

test('PollCard renders percentage bars and viewer checkmark when voted or read-only', async () => {
  const PollCard = await component('PollCard.svelte');
  const votedHtml = render(PollCard, {
    props: {
      poll: samplePoll,
      tally: sampleTally,
      canVote: true,
      onVote: () => {},
    },
  }).body;
  assert.match(votedHtml, /data-poll-mode="results"/);
  assert.match(votedHtml, /75%/);
  assert.match(votedHtml, /25%/);
  assert.match(votedHtml, /Your vote/);
  assert.match(votedHtml, /Change vote/);

  const signedOutHtml = render(PollCard, {
    props: {
      poll: samplePoll,
      tally: { ...sampleTally, viewerOptionIds: [], viewerVoted: false },
      canVote: false,
    },
  }).body;
  assert.match(signedOutHtml, /data-poll-mode="results"/);
  assert.doesNotMatch(signedOutHtml, /Change vote/);
});

test('PollComposerFields renders option inputs, poll type, and duration controls without compiler warnings', async () => {
  const PollComposerFields = await component('PollComposerFields.svelte');
  const html = render(PollComposerFields, {
    props: {
      options: ['Coffee', 'Tea'],
      pollType: 'multiplechoice',
      durationSeconds: 86_400,
      onRemovePoll: () => {},
    },
  }).body;
  assert.match(html, /Option 1/);
  assert.match(html, /Option 2/);
  assert.match(html, /\+ Add option/);
  assert.match(html, /Multiple choice/);
  assert.match(html, /Remove poll/);
});
