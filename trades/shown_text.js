const asEscape = n => `\\u${n.charCodeAt().toString(16).padStart(4, '0')}`;
const controls = '\\u0000-\\u001f\\u007f-\\u009f';
const unseen = '\\u200b-\\u200f\\u2028-\\u202e\\u2060-\\u2069\\ufeff';

const hidden = new RegExp(`[${controls}${unseen}]`, 'g');

/** Make text that someone else wrote safe to show on a screen

  Control characters can move the cursor, hide what is shown after them, or
  write over what was shown before, and some characters are not seen or put
  text in another order. Each is shown as an escape, so that the text reads
  as it was written.

  {
    [text]: <Text Written By Someone Else String>
  }

  @returns
  {
    [text]: <Text To Show String>
  }
*/
module.exports = ({text}) => {
  // Exit early when there is no text to show
  if (typeof text !== 'string') {
    return {};
  }

  return {text: text.replace(hidden, asEscape)};
};
