"use strict";

// ============================================================
// HopperRGS GDK Integration
// ============================================================

const RGS_BASE_URL = (function() {
  const params = new URLSearchParams(window.location.search);
  return params.get('rgsUrl') || 'http://localhost:5001';
})();

const GAME_ID = 'video-poker-jacks-or-better';

const gdkClient = new GDKClient(RGS_BASE_URL, GAME_ID);

// GDK connection state
const gdkState = {
  ready: false,
  dealing: false,   // true while waiting for server deal response
  drawing: false,    // true while waiting for server draw response
  ending: false      // true while calling end()
};

function showGdkError(msg) {
  const banner = document.getElementById('gdk-error-banner');
  if (banner) {
    banner.textContent = msg + ' (click to dismiss)';
    banner.style.display = 'block';
  }
  console.error('[GDK]', msg);
}

function hideLoadingOverlay() {
  const overlay = document.getElementById('gdk-loading-overlay');
  if (overlay) { overlay.style.display = 'none'; }
}

function setLoadingStatus(msg) {
  const el = document.querySelector('#gdk-loading-overlay .status');
  if (el) { el.textContent = msg; }
}

// ============================================================
// Canvas & Layout Setup (unchanged from original)
// ============================================================

let cWidth, cHeight;

const WHr = 0.65;

if(window.innerWidth*WHr>window.innerHeight){
  cHeight = Math.floor(window.innerHeight*0.95);
  cWidth = cHeight/WHr;
}else{
  cWidth = Math.floor(window.innerWidth*0.98);
  cHeight = cWidth*WHr;
}

const cShiftY = 0;
const xMargin = 0;

const bCanvas = document.getElementById("bannerCanvas")
const BGCanvas = document.getElementById('BGCanvas');
const mainCanvas = document.getElementById('mainCanvas');
const aniCanvas = document.getElementById('aniCanvas');
const glassCanvas = document.getElementById('glassCanvas');
const BGctx = BGCanvas.getContext('2d');
const ctx = mainCanvas.getContext('2d');
const anictx = aniCanvas.getContext('2d');
const xBorder = cWidth/50;

const maxCoins = 5;
const minBet = 100, maxBet = minBet*maxCoins;
let numCoins = 1;

const numCards = 5;
const xDif = cWidth/20;
const xDifS = cWidth/40;
const cardW = (cWidth-2*xBorder-(numCards+1)*xDif)/numCards;
const cardWS = (cWidth-2*xBorder-(numCards+1)*xDifS)/numCards;
const HWr = 3/2;
const cardH = cardW*HWr;
const cardHS = cardWS*HWr;

ctx.globalCompositionOperation='destination-over';
BGctx.globalCompositionOperation='destination-over';

bCanvas.style.position = mainCanvas.style.position = BGCanvas.style.position = aniCanvas.style.position = glassCanvas.style.position = 'absolute';
mainCanvas.width = BGCanvas.width = aniCanvas.width = glassCanvas.width = cWidth;
mainCanvas.height = BGCanvas.height = aniCanvas.height =  glassCanvas.height = cHeight;

BGCanvas.style.zIndex = -1;
glassCanvas.style.zIndex = -1;
aniCanvas.style.zIndex = 1;
mainCanvas.style.zIndex = 5;

const paytableMap = new Map([
  ["Coins Wagered", 1],
  ["Royal Flush", 250],
  ["Straight Flush", 50],
  ["4 of a Kind", 25],
  ["Full House", 9],
  ["Flush", 6],
  ["Straight", 4],
  ["3 of a Kind", 3],
  ["2 Pair", 2],
  ["Jacks or Better", 1],
])

const PTKeys = [...paytableMap.keys()];

const PTCords = {
  maxW: cWidth/10,
  xMargin: Math.floor(cWidth/6),
  yTop: Math.floor(cHeight/15),
  yDif: (cHeight/2)/paytableMap.size,
  fontSize: cHeight/25
}

PTCords.xDif = Math.floor((cWidth-PTCords.maxW-PTCords.xMargin)/(maxCoins+1));
PTCords.yDif = Math.floor((cHeight/2)/paytableMap.size);

// ============================================================
// Card ID mapping: server format -> local image format
// Server sends cards like "AH", "10S", "2C", "KD", etc.
// Local images are named like "1H.png", "10S.png", "2C.png", "13D.png"
// ============================================================

/**
 * Convert a server card string to the local image ID format.
 * Server format: rank + suit where rank is A,2-10,J,Q,K and suit is H,S,C,D
 * Local format: number(1-13) + suit(H,S,C,D)
 *
 * Also handles the case where server already sends numeric format (1C, 10H, etc.)
 */
function serverCardToLocalId(serverCard) {
  if (!serverCard || typeof serverCard !== 'string') {
    console.warn('[GDK] Invalid card from server:', serverCard);
    return '1C'; // fallback
  }

  const card = serverCard.trim().toUpperCase();
  const suit = card.slice(-1); // Last char is suit: H, S, C, D

  // Validate suit
  if (!'HSCD'.includes(suit)) {
    console.warn('[GDK] Unknown suit in card:', serverCard);
    return '1C';
  }

  const rankStr = card.slice(0, -1); // Everything before suit

  // Map rank to numeric value
  const rankMap = {
    'A': '1', '1': '1',
    '2': '2', '3': '3', '4': '4', '5': '5',
    '6': '6', '7': '7', '8': '8', '9': '9', '10': '10',
    'J': '11', '11': '11',
    'Q': '12', '12': '12',
    'K': '13', '13': '13'
  };

  const numericRank = rankMap[rankStr];
  if (!numericRank) {
    console.warn('[GDK] Unknown rank in card:', serverCard, 'rankStr:', rankStr);
    return '1C';
  }

  return numericRank + suit;
}

// ============================================================
// setUp module — adapted for server-driven card dealing
// ============================================================

const setUp = (function(){
  const cardPicLoc = "./Images/Cards/";
  const picLoc = "./Images/Misc/";
  const cardImgMap = new Map();
  const miscImgMap = new Map();
  const pics = ['GalaxyBackground.jpg','LeftSideArrow.png','RightSideArrow.png','RedButtonMain.png'];
  const btnPics = [];
  const cardSuits = ['C','S','D','H'];
  const deckCards = []; //All cards in array unshuffled

  cardSuits.forEach((suit)=>{
    for(let i = 1; i<=13; i++){
      deckCards.push(i+suit);
    }
  });

  const deckPics = [];
  deckCards.forEach((card)=>{deckPics.push(card+'.png');})

  const promiseCardImgArr = asyncHelperFunctions.createPromImgArr(deckPics, cardImgMap, cardPicLoc);
  const promiseMiscPicArr = asyncHelperFunctions.createPromImgArr(pics, miscImgMap, picLoc);

  // Wait for images to load, then initialize GDK
  Promise.all(promiseCardImgArr.concat(promiseMiscPicArr)).then(()=>{
    drawBG();
    // Do NOT deal a hand here — wait for GDK init
    initGDK();
  });

  function drawBG(){
    BGctx.drawImage(miscImgMap.get('GalaxyBackground'),0,0,cWidth,cHeight);
  }

  function displayPaytable(){
    let yCord = PTCords.yTop;

    ctx.font = PTCords.fontSize+"px Chela";
    ctx.fillStyle = 'white';
    ctx.textAlign= 'center';
    ctx.textBaseline = "middle";

    paytableMap.forEach((value, key)=>{
      ctx.fillText(key,PTCords.xMargin,yCord);
      for(let i = 1; i<=maxCoins; i++){
        ctx.fillText(value*i,PTCords.xMargin+PTCords.maxW+PTCords.xDif*i,yCord);
      }
      yCord+=PTCords.yDif;
    })
  }
  displayPaytable();

  let hand = new Array(numCards); // Array of card objects

  /**
   * Set up hand display from server-provided card IDs.
   * @param {string[]} serverCards - Array of 5 card strings from server (e.g. ["AH","10S","2C","KD","5H"])
   */
  function dealHandFromServer(serverCards){
    const xStart = xBorder+xDif,
      yLoc = cHeight/2+xDif*HWr;
    for(let i = 0; i<numCards; i++){
      hand[i] = {id: serverCardToLocalId(serverCards[i])};
      hand[i].x = xStart+i*(cardW+xDif);
      hand[i].y = yLoc;
      hand[i].w = cardW;
      hand[i].h = cardH;
      hand[i].selected = false;
    }
    return hand;
  }

  /**
   * Update specific cards in the hand after the draw phase.
   * Only non-held cards are replaced with server-provided replacements.
   * @param {string[]} serverCards - Full array of 5 cards (final hand from server)
   */
  function updateHandFromServer(serverCards){
    const xStart = xBorder+xDifS,
      yLoc = cHeight/2+xDifS*HWr;
    for(let i = 0; i<numCards; i++){
      hand[i].id = serverCardToLocalId(serverCards[i]);
      hand[i].x = xStart+i*(cardWS+xDifS);
      hand[i].y = yLoc;
      hand[i].w = cardWS;
      hand[i].h = cardHS;
      hand[i].selected = true;
    }
    return hand;
  }

  // Defines card clickboxes and draws cards
  function drawCards(){
    ctx.clearRect(0,cHeight*0.55,cWidth,cHeight/2);
    for(let i = 0; i<numCards; i++){
      let c = hand[i];
      ctx.drawImage(setUp.cardImgMap.get(c.id),c.x,c.y,c.w,c.h);
    }
  }

  return{
    drawCards: drawCards,
    hand: hand,
    numCards: numCards,
    dealHandFromServer: dealHandFromServer,
    updateHandFromServer: updateHandFromServer,
    cardImgMap: cardImgMap,
    miscImgMap: miscImgMap,
  }

})()

// ============================================================
// GDK Initialization
// ============================================================

async function initGDK() {
  try {
    setLoadingStatus('Authenticating...');
    await gdkClient.authenticate({
      operatorToken: 'test-operator',
      playerId: 'test-player-1',
      currency: 'EUR'
    });

    setLoadingStatus('Loading game...');
    const initResult = await gdkClient.init({ platform: 'Desktop' });

    // Set balance from server
    account.balance = initResult.balance;
    account.currency = initResult.currency || 'EUR';

    // Register balance update callback
    gdkClient.onBalanceUpdate = function(info) {
      account.balance = info.balance;
      account.currency = info.currency || account.currency;
      if (typeof displayBalance === 'function') {
        displayBalance();
      }
    };

    gdkState.ready = true;
    hideLoadingOverlay();

    // Update balance display now that we have server data
    if (typeof displayBalance === 'function') {
      displayBalance();
    }

    console.log('[GDK] Initialized. Balance:', initResult.balance, initResult.currency,
                'RoundId:', initResult.roundId);

  } catch (err) {
    console.error('[GDK] Init failed:', err);
    hideLoadingOverlay();
    showGdkError('Failed to connect to game server: ' + (err.message || err));
  }
}
