// @ts-check
// The themed packs for Finish the Phrase, picked on the setup screen.
//
// Each pack is a list of phrases (see the Phrase typedef in phrases.js).
// Every phrase has hand-picked `choices`, wrong words that make sense, a `source` shown once the phrase is
// finished, and a `rights` note saying why the line may be used.
//
// Copyright: every `rights` note that starts with "TO VERIFY" still needs
// checking (author death dates for Canada, publication year for the US)
// before release. None of the films are public domain: the movie lines
// rely on a single short quote being low risk. The Sound of Music line is
// a song lyric, which publishers enforce most strictly, so it needs legal
// review or a licence before release. Don't add more protected lyrics.

import { PHRASES } from './phrases';

/** @typedef {import('./phrases').Phrase} Phrase */
/** @typedef {{ key: string, label: string, phrases: Phrase[] }} Pack */

const FILM_QUOTE = 'TO VERIFY: one short line from the film; no stills or posters.';
const SOM_LYRIC =
  'TO VERIFY (HIGHER RISK): short lyric line, still under copyright (Rodgers & Hammerstein). Needs legal review or a licence before release.';
const PD_SONG = 'TO VERIFY: public domain song (check author death date and publication year).';

/** @type {Phrase[]} */
const MOVIES = [
  {
    before: "Here's looking at you,",
    answer: 'kid',
    after: '',
    choices: ['dear', 'friend', 'love'],
    source: 'Casablanca (1942)',
    prompt: 'Did you see this one at the pictures?',
    rights: FILM_QUOTE,
  },
  {
    before: "We'll always have",
    answer: 'Paris',
    after: '',
    choices: ['London', 'tomorrow', 'love'],
    source: 'Casablanca (1942)',
    prompt: 'Have you ever been to Paris?',
    rights: FILM_QUOTE,
  },
  {
    before: "There's no place like",
    answer: 'home',
    after: '',
    choices: ['Kansas', 'here', 'heaven'],
    source: 'The Wizard of Oz (1939)',
    prompt: 'Where was home when you were young?',
    rights: FILM_QUOTE,
  },
  {
    before: "Toto, I've a feeling we're not in Kansas",
    answer: 'anymore',
    after: '',
    choices: ['today', 'tonight', 'again'],
    source: 'The Wizard of Oz (1939)',
    prompt: 'Did the flying monkeys scare you?',
    rights: FILM_QUOTE,
  },
  {
    before: 'After all, tomorrow is another',
    answer: 'day',
    after: '',
    choices: ['chance', 'story', 'morning'],
    source: 'Gone with the Wind (1939)',
    prompt: 'Who did you see this film with?',
    rights: FILM_QUOTE,
  },
  {
    before: "Fasten your seatbelts, it's going to be a bumpy",
    answer: 'night',
    after: '',
    choices: ['ride', 'road', 'trip'],
    source: 'All About Eve (1950)',
    prompt: 'Did you like Bette Davis?',
    rights: FILM_QUOTE,
  },
  {
    before: "All right, Mr. DeMille, I'm ready for my",
    answer: 'close-up',
    after: '',
    choices: ['picture', 'dinner', 'entrance'],
    source: 'Sunset Boulevard (1950)',
    prompt: 'Who was your favourite film star?',
    rights: FILM_QUOTE,
  },
  {
    before: "I could've been a",
    answer: 'contender',
    after: '',
    choices: ['champion', 'somebody', 'winner'],
    source: 'On the Waterfront (1954)',
    prompt: 'Did you ever watch the boxing?',
    rights: FILM_QUOTE,
  },
  {
    before: "Well, nobody's",
    answer: 'perfect',
    after: '',
    choices: ['looking', 'listening', 'home'],
    source: 'Some Like It Hot (1959)',
    prompt: 'Did this one make you laugh?',
    rights: FILM_QUOTE,
  },
  {
    before: 'Every time a bell rings, an angel gets his',
    answer: 'wings',
    after: '',
    choices: ['halo', 'harp', 'wish'],
    source: "It's a Wonderful Life (1946)",
    prompt: 'Do you watch this at Christmas?',
    rights: FILM_QUOTE,
  },
  // The Sound of Music: one short lyric line. Lyrics are the riskiest
  // kind of quote (see SOM_LYRIC), so keep it to this one line.
  {
    before: 'The hills are alive with the sound of',
    answer: 'music',
    after: '',
    choices: ['singing', 'laughter', 'bells'],
    source: 'The Sound of Music (1965)',
    prompt: 'Did you sing along to this film?',
    rights: SOM_LYRIC,
  },
];

/** @type {Phrase[]} */
const SONGS = [
  {
    before: 'Daisy, Daisy, give me your answer,',
    answer: 'do',
    after: '',
    choices: ['dear', 'please', 'now'],
    source: 'Daisy Bell (1892)',
    rights: PD_SONG,
  },
  {
    before: 'Take me out to the ball',
    answer: 'game',
    after: '',
    choices: ['park', 'field', 'dance'],
    source: 'Take Me Out to the Ball Game (1908)',
    prompt: 'Did you have a favourite team?',
    rights: PD_SONG,
  },
  {
    before: 'Shine on, shine on, harvest',
    answer: 'moon',
    after: '',
    choices: ['sun', 'time', 'star'],
    source: 'Shine On, Harvest Moon (1908)',
    rights: PD_SONG,
  },
  {
    before: 'By the light of the',
    answer: 'silvery',
    after: 'moon',
    choices: ['golden', 'shining', 'yellow'],
    source: 'By the Light of the Silvery Moon (1909)',
    rights: PD_SONG,
  },
  {
    before: 'Let me call you',
    answer: 'sweetheart',
    after: '',
    choices: ['darling', 'honey', 'tonight'],
    source: 'Let Me Call You Sweetheart (1910)',
    prompt: 'Who called you sweetheart?',
    rights: PD_SONG,
  },
  {
    before: 'Down by the old mill',
    answer: 'stream',
    after: '',
    choices: ['pond', 'road', 'house'],
    source: 'Down by the Old Mill Stream (1910)',
    rights: PD_SONG,
  },
  {
    before: 'When Irish eyes are',
    answer: 'smiling',
    after: '',
    choices: ['shining', 'dancing', 'singing'],
    source: 'When Irish Eyes Are Smiling (1912)',
    rights: PD_SONG,
  },
  {
    before: 'In the good old',
    answer: 'summertime',
    after: '',
    choices: ['springtime', 'wintertime', 'days'],
    source: 'In the Good Old Summertime (1902)',
    prompt: 'What did you do in the summer?',
    rights: PD_SONG,
  },
  {
    before: "Oh! Susanna, oh don't you cry for",
    answer: 'me',
    after: '',
    choices: ['him', 'long', 'now'],
    source: 'Oh! Susanna (1848)',
    rights: PD_SONG,
  },
  {
    before: 'Home, home on the',
    answer: 'range',
    after: '',
    choices: ['farm', 'hill', 'plain'],
    source: 'Home on the Range (1870s)',
    rights: PD_SONG,
  },
  {
    before: 'My Bonnie lies over the',
    answer: 'ocean',
    after: '',
    choices: ['mountain', 'river', 'meadow'],
    source: 'My Bonnie Lies Over the Ocean (traditional)',
    rights: PD_SONG,
  },
  {
    before: 'Oh my darling, oh my darling, oh my darling',
    answer: 'Clementine',
    after: '',
    choices: ['Caroline', 'Josephine', 'Annie'],
    source: 'Oh My Darling, Clementine (traditional)',
    rights: PD_SONG,
  },
  {
    before: "She'll be coming 'round the",
    answer: 'mountain',
    after: '',
    choices: ['corner', 'river', 'village'],
    source: "She'll Be Coming 'Round the Mountain (traditional)",
    rights: PD_SONG,
  },
];

/** @type {Phrase[]} */
const CAROLS = [
  {
    before: 'Silent night, holy',
    answer: 'night',
    after: '',
    choices: ['light', 'day', 'child'],
    source: 'Silent Night (1818)',
    prompt: 'What was Christmas like when you were little?',
    rights: PD_SONG,
  },
  {
    before: 'Joy to the world, the Lord is',
    answer: 'come',
    after: '',
    choices: ['born', 'here', 'king'],
    source: 'Joy to the World (1719)',
    rights: PD_SONG,
  },
  {
    before: 'Jingle bells, jingle bells, jingle all the',
    answer: 'way',
    after: '',
    choices: ['day', 'night', 'time'],
    source: 'Jingle Bells (1857)',
    prompt: 'Did you ever ride in a sleigh?',
    rights: PD_SONG,
  },
  {
    before: 'Deck the halls with boughs of',
    answer: 'holly',
    after: '',
    choices: ['ivy', 'pine', 'cedar'],
    source: 'Deck the Halls (traditional)',
    rights: PD_SONG,
  },
  {
    before: 'O come, all ye faithful, joyful and',
    answer: 'triumphant',
    after: '',
    choices: ['thankful', 'merry', 'glorious'],
    source: 'O Come, All Ye Faithful (traditional)',
    rights: PD_SONG,
  },
  {
    before: 'Hark! The herald angels',
    answer: 'sing',
    after: '',
    choices: ['play', 'call', 'ring'],
    source: 'Hark! The Herald Angels Sing (1739)',
    rights: PD_SONG,
  },
  {
    before: 'We wish you a merry Christmas and a happy new',
    answer: 'year',
    after: '',
    choices: ['day', 'home', 'morning'],
    source: 'We Wish You a Merry Christmas (traditional)',
    rights: PD_SONG,
  },
  {
    before: 'O little town of',
    answer: 'Bethlehem',
    after: '',
    choices: ['Nazareth', 'Galilee', 'Jerusalem'],
    source: 'O Little Town of Bethlehem (1868)',
    rights: PD_SONG,
  },
  {
    before: 'Away in a manger, no crib for a',
    answer: 'bed',
    after: '',
    choices: ['bear', 'blanket', 'baby'],
    source: 'Away in a Manger (1880s)',
    rights: PD_SONG,
  },
  {
    before: 'God rest ye merry,',
    answer: 'gentlemen',
    after: '',
    choices: ['children', 'shepherds', 'neighbours'],
    source: 'God Rest Ye Merry, Gentlemen (traditional)',
    rights: PD_SONG,
  },
];

/** @type {Phrase[]} */
const HYMNS = [
  {
    before: 'Amazing grace, how sweet the',
    answer: 'sound',
    after: '',
    choices: ['song', 'voice', 'word'],
    source: 'Amazing Grace (1779)',
    prompt: 'Did you sing in a choir?',
    rights: PD_SONG,
  },
  {
    before: 'Abide with me, fast falls the',
    answer: 'eventide',
    after: '',
    choices: ['evening', 'darkness', 'shadow'],
    source: 'Abide with Me (1847)',
    rights: PD_SONG,
  },
  {
    before: 'Rock of Ages, cleft for',
    answer: 'me',
    after: '',
    choices: ['all', 'thee', 'us'],
    source: 'Rock of Ages (1763)',
    rights: PD_SONG,
  },
  {
    before: 'What a friend we have in',
    answer: 'Jesus',
    after: '',
    choices: ['heaven', 'Mary', 'God'],
    source: 'What a Friend We Have in Jesus (1855)',
    rights: PD_SONG,
  },
  {
    before: 'Holy, holy, holy, Lord God',
    answer: 'Almighty',
    after: '',
    choices: ['Eternal', 'of Hosts', 'in Heaven'],
    source: 'Holy, Holy, Holy (1826)',
    rights: PD_SONG,
  },
  {
    before: 'On a hill far away stood an old rugged',
    answer: 'cross',
    after: '',
    choices: ['church', 'tree', 'house'],
    source: 'The Old Rugged Cross (1913)',
    rights: PD_SONG,
  },
  {
    before: 'When peace like a',
    answer: 'river',
    after: 'attendeth my way',
    choices: ['dove', 'morning', 'song'],
    source: 'It Is Well with My Soul (1876)',
    rights: PD_SONG,
  },
  {
    before: 'All things bright and',
    answer: 'beautiful',
    after: '',
    choices: ['wonderful', 'colourful', 'joyful'],
    source: 'All Things Bright and Beautiful (1848)',
    rights: PD_SONG,
  },
  {
    before: "The Lord's my",
    answer: 'shepherd',
    after: '',
    choices: ['keeper', 'father', 'helper'],
    source: 'Psalm 23 (Scottish Psalter, 1650)',
    rights: PD_SONG,
  },
  {
    before: 'Onward, Christian',
    answer: 'soldiers',
    after: '',
    choices: ['children', 'pilgrims', 'brothers'],
    source: 'Onward, Christian Soldiers (1865)',
    rights: PD_SONG,
  },
];

/**
 * All packs in the order shown on the setup screen. Sayings first: it is
 * the original game and the easiest.
 * @type {Pack[]}
 */
export const PACKS = [
  { key: 'sayings', label: 'Sayings', phrases: PHRASES },
  { key: 'movies', label: 'At the Movies', phrases: MOVIES },
  { key: 'songs', label: 'Old Songs', phrases: SONGS },
  { key: 'carols', label: 'Carols', phrases: CAROLS },
  { key: 'hymns', label: 'Hymns', phrases: HYMNS },
];

/**
 * The pack with this key; unknown falls back to Sayings.
 * @param {string | undefined} key
 * @returns {Pack}
 */
export function packFor(key) {
  return PACKS.find((p) => p.key === key) ?? PACKS[0];
}
