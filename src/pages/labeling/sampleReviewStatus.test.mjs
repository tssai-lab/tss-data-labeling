import assert from 'node:assert/strict';
import test from 'node:test';
import { getProjectSampleStatus } from './sampleReviewStatus.mjs';

test('an accepted result in any specification makes the project sample accepted', () => {
  assert.equal(
    getProjectSampleStatus(['spec-v1', 'spec-v2'], [
      { specVersionId: 'spec-v1', status: 'NEEDS_REVISION' },
      { specVersionId: 'spec-v2', status: 'ACCEPTED' },
    ]),
    'ACCEPTED',
  );
});

test('an unreviewed result in another specification takes priority over an old revision request', () => {
  assert.equal(
    getProjectSampleStatus(['spec-v2'], [
      { specVersionId: 'spec-v1', status: 'NEEDS_REVISION' },
    ]),
    'UNREVIEWED',
  );
});

test('a sample with only revision requests is marked for relabeling', () => {
  assert.equal(
    getProjectSampleStatus(['spec-v1'], [
      { specVersionId: 'spec-v1', status: 'NEEDS_REVISION' },
    ]),
    'NEEDS_REVISION',
  );
});

test('a sample with no result or review in any specification is not annotated', () => {
  assert.equal(getProjectSampleStatus([], []), 'NOT_ANNOTATED');
});
