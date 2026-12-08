export const shopOrigin = 'https://fxg.jinritemai.com';
export const loginUrl = `${shopOrigin}/login/common`;
export const draftUrl = `${shopOrigin}/ffa/g/draft`;
export const searchPlaceholder = '请输入商品名称/商品ID/商家编码，多条可用逗号隔开';

export function readDraftRow(productId) {
  if (location.origin !== 'https://fxg.jinritemai.com' || location.pathname !== '/ffa/g/draft') return null;
  const rows = Array.from(document.querySelectorAll('tbody tr')).filter((row) => {
    const identity = row.innerText.match(/(?:^|\n)ID:\s*(\d+)/)?.[1];
    return identity === productId && row.innerText.split('\n').some((line) => line.trim() === '待提交');
  });
  if (rows.length !== 1) return null;
  const cells = rows[0].querySelectorAll('td');
  const title = cells[1]?.innerText.split('\n').find((line) => line.trim() && !line.trim().startsWith('ID:'))?.trim();
  return title ? { productId, title, state: '待提交' } : null;
}
