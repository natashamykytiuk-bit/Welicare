// @ts-check
// Familiar sayings, nursery rhymes and pairings for Finish the Phrase.
//
// Chosen because they live in long-term memory, which dementia usually
// spares longest, so most residents can finish them. Each phrase is split
// around the missing word: `before` + ___ + `after` (after is often empty).
//
// Every `answer` must be different from all the others: the wrong choices
// in a question are other phrases' answers, so a repeated answer could
// appear as a "wrong" button that is actually right.
// (tests/finishThePhraseLogic.test.js checks this.)

/**
 * One phrase. Only before/answer/after are required; the themed packs
 * (packs.js) add the rest.
 * - choices: hand-picked wrong words that make sense in the phrase, so
 *   the resident has to really recall the line (not just spot the one
 *   word that fits). Difficulty decides how many of them are shown.
 * - source: shown under the finished phrase, e.g. "Casablanca (1942)".
 * - prompt: a question for the caregiver to start a conversation.
 * - rights: why we may use this line. Every entry still marked
 *   "TO VERIFY" needs checking before release.
 * @typedef {{
 *   before: string, answer: string, after: string,
 *   choices?: string[], source?: string, prompt?: string, rights?: string,
 * }} Phrase
 */

/** @type {Phrase[]} */
export const PHRASES = [
  {
    before: 'An apple a day keeps the',
    answer: 'doctor',
    after: 'away',
    choices: ['nurse', 'dentist', 'neighbours'],
  },
  {
    before: 'The early bird catches the',
    answer: 'worm',
    after: '',
    choices: ['bug', 'seed', 'fish'],
  },
  {
    before: 'Every cloud has a silver',
    answer: 'lining',
    after: '',
    choices: ['spoon', 'edge', 'ring'],
  },
  {
    before: 'Twinkle, twinkle, little',
    answer: 'star',
    after: '',
    choices: ['light', 'bird', 'moon'],
  },
  {
    before: 'Better late than',
    answer: 'never',
    after: '',
    choices: ['ever', 'tomorrow', 'sorry'],
  },
  {
    before: 'Actions speak louder than',
    answer: 'words',
    after: '',
    choices: ['thunder', 'music', 'shouts'],
  },
  {
    before: "Don't count your chickens before they",
    answer: 'hatch',
    after: '',
    choices: ['grow', 'sing', 'lay'],
  },
  { before: 'Two peas in a', answer: 'pod', after: '', choices: ['bowl', 'pot', 'row'] },
  { before: 'As busy as a', answer: 'bee', after: '', choices: ['beaver', 'ant', 'bird'] },
  { before: 'As quiet as a', answer: 'mouse', after: '', choices: ['lamb', 'church', 'kitten'] },
  { before: 'As good as', answer: 'gold', after: '', choices: ['new', 'silver', 'ever'] },
  {
    before: 'Happy',
    answer: 'birthday',
    after: 'to you',
    choices: ['holidays', 'new year', 'anniversary'],
  },
  {
    before: "Where there's a will, there's a",
    answer: 'way',
    after: '',
    choices: ['road', 'chance', 'wish'],
  },
  {
    before: 'Too many cooks spoil the',
    answer: 'broth',
    after: '',
    choices: ['soup', 'stew', 'dinner'],
  },
  {
    before: "Rome wasn't built in a",
    answer: 'day',
    after: '',
    choices: ['week', 'year', 'month'],
  },
  { before: 'Look before you', answer: 'leap', after: '', choices: ['jump', 'speak', 'fall'] },
  {
    before: 'Birds of a feather flock',
    answer: 'together',
    after: '',
    choices: ['south', 'home', 'close'],
  },
  { before: 'Hickory, dickory,', answer: 'dock', after: '', choices: ['clock', 'down', 'mouse'] },
  {
    before: 'Humpty Dumpty sat on a',
    answer: 'wall',
    after: '',
    choices: ['chair', 'fence', 'hill'],
  },
  { before: 'Mary had a little', answer: 'lamb', after: '', choices: ['dog', 'pony', 'goat'] },
  { before: 'A stitch in time saves', answer: 'nine', after: '', choices: ['ten', 'time', 'many'] },
  {
    before: 'Slow and steady wins the',
    answer: 'race',
    after: '',
    choices: ['prize', 'day', 'game'],
  },
  {
    before: "There's no place like",
    answer: 'home',
    after: '',
    choices: ['here', 'Kansas', 'heaven'],
  },
  {
    before: 'The grass is always greener on the other',
    answer: 'side',
    after: '',
    choices: ['field', 'fence', 'hill'],
  },
  {
    before: "It's raining cats and",
    answer: 'dogs',
    after: '',
    choices: ['mice', 'frogs', 'buckets'],
  },
  { before: 'Bread and', answer: 'butter', after: '', choices: ['jam', 'cheese', 'honey'] },
  { before: 'Salt and', answer: 'pepper', after: '', choices: ['vinegar', 'sugar', 'spice'] },
  { before: 'Fish and', answer: 'chips', after: '', choices: ['peas', 'bread', 'potatoes'] },
  {
    before: 'Time for a nice cup of',
    answer: 'tea',
    after: '',
    choices: ['coffee', 'cocoa', 'soup'],
  },
  {
    before: 'Early to bed and early to',
    answer: 'rise',
    after: '',
    choices: ['shine', 'wake', 'work'],
  },
  { before: 'Easy come, easy', answer: 'go', after: '', choices: ['come', 'spend', 'leave'] },
  {
    before: 'Out of sight, out of',
    answer: 'mind',
    after: '',
    choices: ['heart', 'time', 'reach'],
  },
  {
    before: 'Practice makes',
    answer: 'perfect',
    after: '',
    choices: ['progress', 'better', 'easy'],
  },
  {
    before: "All's well that ends",
    answer: 'well',
    after: '',
    choices: ['happily', 'soon', 'good'],
  },
  {
    before: 'Laughter is the best',
    answer: 'medicine',
    after: '',
    choices: ['music', 'cure', 'gift'],
  },
  {
    before: 'Jack and Jill went up the',
    answer: 'hill',
    after: '',
    choices: ['stairs', 'road', 'mountain'],
  },
  { before: 'Row, row, row your', answer: 'boat', after: '', choices: ['oars', 'ship', 'canoe'] },
  { before: 'Rain, rain, go', answer: 'away', after: '', choices: ['today', 'home', 'again'] },
  {
    before: 'A friend in need is a friend',
    answer: 'indeed',
    after: '',
    choices: ['always', 'forever', 'too'],
  },
  {
    before: 'Absence makes the heart grow',
    answer: 'fonder',
    after: '',
    choices: ['stronger', 'warmer', 'older'],
  },
];
