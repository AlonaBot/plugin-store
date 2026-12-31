/** 索引和收录申请只使用完整的 owner/repo。 */
export function validRepository(repo) {
  return typeof repo === 'string' && /^[\w.-]+\/[\w.-]+$/.test(repo) && !repo.split('/').some(part => part === '.' || part === '..');
}
