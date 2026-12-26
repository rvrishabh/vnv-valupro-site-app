/** Random v4 UUID. Only has to be unique — it names an upload, it is not a secret. */
export const createUuid = () =>
  'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, char => {
    const random = Math.floor(Math.random() * 16);
    // eslint-disable-next-line no-bitwise
    return (char === 'x' ? random : (random & 0x3) | 0x8).toString(16);
  });
