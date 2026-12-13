/** Lower case without accents, so "Hóa Đơn" and "hoa don" compare equal. */
export const foldText = (value: string): string =>
  value
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase();
