"use strict";

const account = {
  balance: 0,  // Will be set from server via GDK init
  bet: 100,
  currency: 'EUR'
}

let draw = true;      // true = Deal phase next (button shows "Deal"), false = Draw phase next (button shows "Draw")
let canPlay = true;
let hand = setUp.hand;
const winningSound = new asyncHelperFunctions.Sound('./Sounds/ElectroWin.wav');

// ============================================================
// GDK Server Deal — Phase 1: deal 5 cards
// ============================================================

async function serverDeal() {
  if (!gdkState.ready) {
    showGdkError('Game server not connected');
    return false;
  }
  if (gdkState.dealing || gdkState.drawing) {
    return false; // Already in progress
  }

  const betAmountMajor = account.bet / 100; // Convert from minor units (cents) to major units
  gdkState.dealing = true;

  try {
    const result = await gdkClient.play(betAmountMajor, {
      action: 'deal'
    });

    // Extract the 5 dealt cards from server outcome
    const outcome = result.outcome;
    if (!outcome || !outcome.cards || outcome.cards.length < 5) {
      throw new Error('Server did not return 5 cards in deal response');
    }

    // Update balance from server
    account.balance = result.balance;

    // Display the server-dealt cards
    hand = setUp.dealHandFromServer(outcome.cards);
    setUp.drawCards();

    // Enable hold/discard clicking — glass canvas goes behind
    glassCanvas.style.zIndex = -1;

    console.log('[GDK] Deal complete. Cards:', outcome.cards,
                'Balance:', result.balance, 'RoundEnded:', result.isRoundEnded);

    gdkState.dealing = false;
    return true;

  } catch (err) {
    gdkState.dealing = false;
    console.error('[GDK] Deal failed:', err);

    if (err.isInsufficientFunds) {
      showGdkError('Insufficient funds');
      canPlay = false;
      glassCanvas.style.zIndex = 10;
    } else {
      showGdkError('Deal failed: ' + (err.message || err));
    }
    return false;
  }
}

// ============================================================
// GDK Server Draw — Phase 2: hold/discard, draw replacements
// ============================================================

async function serverDraw() {
  if (!gdkState.ready) {
    showGdkError('Game server not connected');
    return false;
  }
  if (gdkState.dealing || gdkState.drawing) {
    return false;
  }

  // Build the held array from the current hand selection
  const held = [];
  for (let i = 0; i < numCards; i++) {
    held.push(hand[i].selected);
  }

  gdkState.drawing = true;

  try {
    const result = await gdkClient.play(0, {
      action: 'draw',
      parameters: { held: held }
    });

    const outcome = result.outcome;
    if (!outcome || !outcome.cards || outcome.cards.length < 5) {
      throw new Error('Server did not return 5 cards in draw response');
    }

    // Update balance from server
    account.balance = result.balance;

    // Update the displayed hand with final cards from server
    hand = setUp.updateHandFromServer(outcome.cards);
    setUp.drawCards();

    // Block further card clicking until next hand
    glassCanvas.style.zIndex = 1;

    // Display winning hand evaluation from server
    let serverWinAmount = result.winAmount || 0;
    let serverHandName = null;
    if (outcome.handName) {
      serverHandName = outcome.handName;
    } else if (outcome.evaluation) {
      serverHandName = outcome.evaluation;
    }

    // Use server hand evaluation if provided, otherwise use local evaluation
    if (serverHandName && serverWinAmount > 0) {
      displayServerWinners(serverHandName, serverWinAmount);
      winningSound.play();
    } else {
      // Fallback: evaluate locally for display, but trust server balance
      let localPayout = findWinners();
      if (localPayout !== 0) {
        winningSound.play();
      }
    }

    console.log('[GDK] Draw complete. Cards:', outcome.cards,
                'Win:', serverWinAmount, 'Hand:', serverHandName,
                'Balance:', result.balance, 'RoundEnded:', result.isRoundEnded);

    // End the round
    gdkState.drawing = false;
    await endRound();

    return true;

  } catch (err) {
    gdkState.drawing = false;
    console.error('[GDK] Draw failed:', err);
    showGdkError('Draw failed: ' + (err.message || err));
    return false;
  }
}

// ============================================================
// End round and prepare for next hand
// ============================================================

async function endRound() {
  if (gdkState.ending) { return; }
  gdkState.ending = true;

  try {
    const endResult = await gdkClient.end();
    account.balance = endResult.balance;
    console.log('[GDK] Round ended. Balance:', endResult.balance);
  } catch (err) {
    console.error('[GDK] EndRound failed:', err);
    // Non-fatal — balance will sync on next init
  }

  gdkState.ending = false;
}

// ============================================================
// New hand — start a fresh round via GDK
// ============================================================

async function newHand() {
  anictx.clearRect(0,0,cWidth,cHeight);

  if (!gdkState.ready) {
    showGdkError('Game server not connected');
    return;
  }

  // Start a new round on the server
  try {
    const initResult = await gdkClient.newRound();
    account.balance = initResult.balance;
    console.log('[GDK] New round started. RoundId:', initResult.roundId, 'Balance:', initResult.balance);
  } catch (err) {
    console.error('[GDK] newRound failed:', err);
    showGdkError('Could not start new round: ' + (err.message || err));
    return;
  }

  // Now deal via server
  const success = await serverDeal();
  if (success) {
    canPlay = true;
  }
}

// ============================================================
// Display server-evaluated winner
// ============================================================

function displayServerWinners(handName, winAmount) {
  const yWinDisplay = cHeight*0.75;
  const PT = PTCords;
  const boxH = Math.floor(cHeight/15), boxW = Math.floor(cWidth/15);
  anictx.fillStyle = 'yellow';
  anictx.globalAlpha = 0.6;

  // Try to highlight the paytable row
  const ptIndex = PTKeys.indexOf(handName);
  if (ptIndex >= 0) {
    anictx.fillRect(PT.xMargin+PT.maxW+PT.xDif*numCoins-boxW/2, PT.yTop+PT.yDif*ptIndex-boxH/2, boxW, boxH);
  }

  ctx.fillStyle = 'rgb(180,15,15)';
  ctx.shadowOffsetX = cWidth/200;
  ctx.shadowOffsetY = cHeight/200;
  ctx.shadowColor = "rgba(0,0,0,0.5)";
  ctx.shadowBlur = 4;
  ctx.font = cHeight/5+"px TheBlacklist";
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(handName, cWidth/2, yWinDisplay, cWidth*0.95);

  // Reset shadow
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 0;
  ctx.shadowBlur = 0;
}

// ============================================================
// Local hand evaluation (fallback display only, not used for payouts)
// Server is authoritative for all balance changes.
// ============================================================

function findWinners(){
  let cardNums = hand.map(card=>card.id.substring(0,card.id.length-1)).map(num=>parseInt(num)).sort((a,b)=>a-b);
  let cardSuits = hand.map(card=>card.id.substring(card.id.length-1,card.id.length)).sort();
  cardSuits.sort();

  const yWinDisplay = cHeight*0.75;
  ctx.fillStyle = 'rgb(180,15,15)';
  ctx.shadowOffsetX = cWidth/200;
  ctx.shadowOffsetY = cHeight/200;
  ctx.shadowColor = "rgba(0,0,0,0.5)";
  ctx.shadowBlur = 4;
  ctx.font = cHeight/5+"px TheBlacklist";
  let nDoubles=0,
    nTrips=0,
    pairs = [];

  //check for pairs/trips/four of a kind
  for(let i = 0; i<numCards-1; i++){
    if(cardNums[i]==cardNums[i+1]){
      if(cardNums[i]==cardNums[i+2]&&i<numCards-2){
        if(cardNums[i]==cardNums[i+3]&&i<numCards-3){
          return displayWinners('4 of a Kind');
        }else{i++;nTrips++;}
      }else{nDoubles++; pairs.push(cardNums[i])}
    }
  }

  if(nDoubles===1&&nTrips===1){
    return displayWinners('Full House');
  }else if(nDoubles===2){
    return displayWinners('2 Pair');
  }else if(nTrips==1){
    return displayWinners('3 of a Kind');
  }else if(nDoubles===1 && (parseInt(pairs[0])>10||parseInt(pairs[0])===1)){
    return displayWinners('Jacks or Better');
  }

  let uniqCardNums = [...new Set(cardNums)];
  let uniqCardSuits = [...new Set(cardSuits)];

  if(uniqCardSuits.length==1){
    if(uniqCardNums.length==5){
      if(uniqCardNums[0]==1&&uniqCardNums[1]==10&&uniqCardNums[4]==13){
        return displayWinners('Royal Flush');
      }else if(uniqCardNums[4]-uniqCardNums[0]==4){
        return displayWinners('Straight Flush');
      }else{
        return displayWinners('Flush');
      }

    }else{
      return displayWinners('Flush');
    }

  }else if(uniqCardNums.length==5){
    if((uniqCardNums[4]-uniqCardNums[0]==4)||(uniqCardNums[0]==1&&uniqCardNums[1]==10&&uniqCardNums[4]==13)){
      return displayWinners('Straight');
    }
  }
  return 0;
}

function displayWinners(winner){
  const yWinDisplay = cHeight*0.75;
  const PT = PTCords;
  const boxH = Math.floor(cHeight/15), boxW = Math.floor(cWidth/15);
  anictx.fillStyle = 'yellow';
  anictx.globalAlpha = 0.6;

  anictx.fillRect(PT.xMargin+PT.maxW+PT.xDif*numCoins-boxW/2, PT.yTop+PT.yDif*PTKeys.indexOf(winner)-boxH/2,boxW,boxH);
  ctx.fillText(winner,cWidth/2,yWinDisplay, cWidth*0.95);
  // Return non-zero to signal a win was found (display only)
  return 1;
}

// updateBalance is no longer used for payout calculations.
// Balance is always set by the server.
function updateBalance(){
  // Display-only local evaluation
  findWinners();
  // Balance is already updated from server response
  console.log('[GDK] Balance (from server): ', account.balance);
}
