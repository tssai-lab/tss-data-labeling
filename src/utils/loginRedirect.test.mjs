import assert from 'node:assert/strict';
import test from 'node:test';
import { loadTypeScriptModule } from '../../scripts/qa/load-typescript-module.mjs';

const training = 'http://portal.test';
const labeling = 'http://portal.test:8001';

function destination(origin, redirect) {
  const search = redirect ? '?' + new URLSearchParams({ redirect }) : '';
  const { getPlatformLoginDestination } = loadTypeScriptModule(
    new URL('./loginRedirect.ts', import.meta.url),
    { '@umijs/max': { history: { location: { search } } } },
    { URL, window: { location: new URL(origin + '/#/user/login' + search) },
      process: { env: { LABELING_PLATFORM_URL: labeling + '/#/labeling' } } },
  );
  return getPlatformLoginDestination();
}

test('sign-in finishes in the selected workspace, including a labeling subpage', () => {
  assert.equal(destination(training, '/dashboard'), '/dashboard');
  assert.equal(destination(labeling, '/labeling'), '/labeling');
  assert.equal(destination(labeling, '/labeling/projects/1?panel=data'), '/labeling');
});

test('missing, obsolete and external return targets fall back to this origin’s workspace', () => {
  for (const redirect of [undefined, '/', '/platforms', '/user/login', '//example.org']) {
    assert.equal(destination(training, redirect), '/dashboard');
    assert.equal(destination(labeling, redirect), '/labeling');
  }
});
