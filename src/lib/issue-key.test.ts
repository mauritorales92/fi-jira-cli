import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { isValidIssueKey, normalizeIssueKey } from './issue-key.js';

describe('issue-key', () => {
  test('normalizeIssueKey pasa a mayúsculas y recorta espacios', () => {
    assert.equal(normalizeIssueKey('wqm-136'), 'WQM-136');
    assert.equal(normalizeIssueKey('  WQM-136  '), 'WQM-136');
    assert.equal(normalizeIssueKey('Wqm-136'), 'WQM-136');
  });

  test('isValidIssueKey acepta keys bien formadas', () => {
    assert.equal(isValidIssueKey('WQM-136'), true);
    assert.equal(isValidIssueKey('A1-1'), true);
    assert.equal(isValidIssueKey('PROJ-42'), true);
    assert.equal(isValidIssueKey('AB12-9999'), true);
  });

  test('isValidIssueKey rechaza formatos inválidos', () => {
    assert.equal(isValidIssueKey('wqm-136'), false); // hay que normalizar antes
    assert.equal(isValidIssueKey('WQM136'), false); // sin guión
    assert.equal(isValidIssueKey('WQM-'), false); // sin número
    assert.equal(isValidIssueKey('-136'), false); // sin proyecto
    assert.equal(isValidIssueKey('1WQM-136'), false); // empieza con dígito
    assert.equal(isValidIssueKey('WQM 136'), false); // espacio en vez de guión
    assert.equal(isValidIssueKey(''), false);
    // Jira exige 2+ caracteres en la key de proyecto; coincide con el regex actual.
    assert.equal(isValidIssueKey('X-1'), false);
  });
});
