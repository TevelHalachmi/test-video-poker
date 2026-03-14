/**
 * HopperRGS GDK Client Library
 *
 * Shared JavaScript library for all casino games to communicate with HopperRGS
 * via the Pariplay GDK v1.08/v1.09 protocol.
 *
 * GDK Endpoint Mapping:
 *   init()       -> POST /Client/LoadGame
 *   play()       -> POST /Client/PlaceBet
 *   end()        -> POST /Client/EndGame
 *   getBalance() -> POST /Client/GetBalance
 *   notify()     -> POST /Client/Notify
 *   action()     -> POST /Client/Action
 *
 * Authentication: Query string tokens (?ClientToken=xxx&PlayerTokenId=yyy)
 * All responses return HTTP 200; errors are in the Status.ErrCode field.
 */

class GDKClient {
  /**
   * @param {string} rgsBaseUrl - Base URL of HopperRGS (e.g., "http://localhost:5001")
   * @param {string} gameId - Unique game identifier (e.g., "slot-machine-classic")
   */
  constructor(rgsBaseUrl, gameId) {
    this.rgsBaseUrl = rgsBaseUrl.replace(/\/+$/, ''); // Remove trailing slashes
    this.gameId = gameId;
    this.clientToken = null;
    this.playerTokenId = null;
    this.sessionId = null;
    this.roundId = null;
    this.lastEngineState = '';
    this.balance = 0;
    this.realBalance = 0;
    this.bonusBalance = 0;
    this.currency = 'EUR';
    this.isInitialized = false;
    this.betLimits = null;
    this.paytable = null;
    this.stakes = [];
    this.defaultStake = 1;
    this.gameConfig = null;
    this.player = null;

    // Event callbacks
    this.onBalanceUpdate = null;
    this.onError = null;
    this.onRoundStart = null;
    this.onRoundEnd = null;
  }

  /**
   * Create a new session via the REST auth endpoint.
   * Must be called before init() if no tokens are available.
   *
   * @param {Object} params - Auth parameters
   * @param {string} params.operatorToken - Operator identifier (e.g., "test-operator")
   * @param {string} params.playerId - Player identifier
   * @param {string} [params.jurisdiction] - Jurisdiction code (default: "MT")
   * @param {string} [params.currency] - Currency code (default: "EUR")
   * @param {string} [params.language] - Language code (default: "en")
   * @param {string} [params.ipAddress] - Player IP (default: "127.0.0.1")
   * @returns {Promise<{sessionToken: string, sessionId: string, playerId: string}>}
   */
  async authenticate(params) {
    const body = {
      OperatorToken: params.operatorToken || 'test-operator',
      PlayerId: params.playerId || 'test-player-1',
      GameId: this.gameId,
      IpAddress: params.ipAddress || '127.0.0.1',
      Jurisdiction: params.jurisdiction || 'MT',
      Country: params.country || 'MT',
      Regulation: params.regulation || 'MGA',
      Currency: params.currency || 'EUR',
      Language: params.language || 'en'
    };

    const response = await this._fetchJSON(`${this.rgsBaseUrl}/api/v1/client/auth`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });

    if (!response.success) {
      throw new GDKError(
        response.error?.message || 'Authentication failed',
        -1, 0, 0
      );
    }

    this.clientToken = response.data.sessionToken;
    this.sessionId = response.data.sessionId;
    this.playerTokenId = response.data.playerId;

    return {
      sessionToken: this.clientToken,
      sessionId: this.sessionId,
      playerId: response.data.playerId
    };
  }

  /**
   * Set tokens directly (if obtained externally, e.g., from URL parameters).
   *
   * @param {string} clientToken - Session token
   * @param {string|number} [playerTokenId] - Player token ID
   */
  setTokens(clientToken, playerTokenId) {
    this.clientToken = clientToken;
    if (playerTokenId !== undefined) {
      this.playerTokenId = playerTokenId;
    }
  }

  /**
   * Initialize the game session (calls /Client/LoadGame).
   * Gets game config, balance, bet limits, regulation settings, and starts a round.
   *
   * @param {Object} [options] - Optional parameters
   * @param {boolean} [options.demoMode] - true for demo/fun mode
   * @param {string} [options.platform] - "Desktop", "Mobile", "Tablet"
   * @param {string} [options.language] - ISO 639-1 language code
   * @param {string} [options.lobbyUrl] - Operator lobby URL
   * @param {string} [options.depositUrl] - Operator deposit URL
   * @returns {Promise<GDKInitResult>}
   */
  async init(options = {}) {
    this._requireToken();

    const body = {
      GameCode: this.gameId,
      GameId: this.gameId,
      DemoMode: options.demoMode || false,
      Platform: options.platform || 'Desktop',
      Language: options.language || 'en',
      LobbyUrl: options.lobbyUrl || '',
      DepositUrl: options.depositUrl || '',
      ResponsibleGamingUrl: options.responsibleGamingUrl || '',
      FinancialMode: options.demoMode ? 1 : 0,
      CurrencyCode: options.currency || this.currency,
      CurrencyMultiplier: 1,
      LanguageCode: options.language || 'en'
    };

    const response = await this._gdkPost('/Client/LoadGame', body);
    this._checkStatus(response);

    // Store session data
    const initStatus = response.Status || {};
    this.roundId = response.RoundId;
    this.sessionId = response.SessionId;
    this.balance = initStatus.Balance ?? response.Balance ?? 0;
    this.realBalance = initStatus.RealBalance ?? response.RealBalance ?? 0;
    this.bonusBalance = initStatus.BonusBalance ?? response.BonusBalance ?? 0;
    this.currency = initStatus.Currency || response.CurrencyCode || this.currency;
    this.isInitialized = true;

    // Store config
    this.betLimits = response.BetLimits || null;
    this.paytable = response.Paytable || null;
    this.stakes = response.Stakes || response.PossibleStakes || [];
    this.defaultStake = response.DefaultStake || 1;
    this.player = response.Player || null;
    this.gameConfig = {
      gameId: response.GameId,
      gameName: response.GameName,
      gameType: response.GameType,
      gameVersion: response.GameVersion,
      engine: response.Engine || null,
      regulation: response.RegulationSettings || null,
      jackpots: response.Jackpots || [],
      freeRoundsAvailable: response.FreeRoundsAvailable || 0,
      hasUnfinishedRound: response.HasUnfinishedRound || false,
      unfinishedRoundId: response.UnfinishedRoundId || ''
    };

    // Handle unfinished round
    if (response.HasUnfinishedRound && response.UnfinishedRoundId) {
      this.roundId = response.UnfinishedRoundId;
    }

    if (response.LastEngineState) {
      this.lastEngineState = response.LastEngineState;
    }

    this._emitBalanceUpdate();
    if (this.onRoundStart) {
      this.onRoundStart(this.roundId);
    }

    return {
      balance: this.balance,
      realBalance: this.realBalance,
      bonusBalance: this.bonusBalance,
      currency: this.currency,
      sessionId: this.sessionId,
      roundId: this.roundId,
      config: this.gameConfig,
      betLimits: this.betLimits,
      paytable: this.paytable,
      stakes: this.stakes,
      defaultStake: this.defaultStake,
      player: this.player
    };
  }

  /**
   * Place a bet / perform a game action (calls /Client/PlaceBet).
   *
   * @param {number} betAmount - Stake amount in major units (e.g., 1.0 = 1 EUR). Use 0 for non-financial actions.
   * @param {Object} [betOptions] - Game-specific bet options
   * @param {string} [betOptions.action] - Action type: "spin", "deal", "hit", "stand", "double", "split", "cashout"
   * @param {number} [betOptions.lines] - Number of lines (slots)
   * @param {number} [betOptions.coinValue] - Coin value (slots)
   * @param {number} [betOptions.coinsPerLine] - Coins per line (slots)
   * @param {number} [betOptions.betLevel] - Bet level
   * @param {number} [betOptions.multiplier] - Bet multiplier
   * @param {number} [betOptions.sideBet] - Side bet amount
   * @param {string} [betOptions.sideBetType] - Side bet type
   * @param {Object} [betOptions.parameters] - Game-specific key-value parameters
   * @param {boolean} [betOptions.isFreeRound] - Is this a free round?
   * @param {string} [betOptions.voucherId] - Voucher ID for free rounds
   * @param {Object} [betOptions.gambleChoice] - Gamble/double-up choice
   * @returns {Promise<GDKPlayResult>}
   */
  async play(betAmount, betOptions = {}) {
    this._requireInit();

    const isFinancial = betAmount > 0;
    const action = betOptions.action || 'spin';

    const body = {
      RoundId: this.roundId,
      Input: {
        Stake: betAmount,
        CoinValue: betOptions.coinValue || 0,
        CoinsPerLine: betOptions.coinsPerLine || 0,
        Lines: betOptions.lines || 0,
        BetLevel: betOptions.betLevel || 1,
        Multiplier: betOptions.multiplier || 1,
        SideBet: betOptions.sideBet || 0,
        SideBetType: betOptions.sideBetType || null,
        Parameters: betOptions.parameters || {},
        LastEngineState: this.lastEngineState || '',
        ExtraData: betOptions.extraData || ''
      },
      IsFreeRound: betOptions.isFreeRound || false,
      VoucherId: betOptions.voucherId || null,
      GambleChoice: betOptions.gambleChoice || null,
      Action: action,
      FinancialCallRequired: isFinancial
    };

    const response = await this._gdkPost('/Client/PlaceBet', body);

    // Handle ErrType=2 (Notification polling)
    if (response.Status && response.Status.ErrType === 2) {
      return await this._pollNotify(response);
    }

    this._checkStatus(response);

    // Update state
    this._updateBalanceFromResponse(response);

    if (response.LastEngineState) {
      this.lastEngineState = response.LastEngineState;
    }

    const ticket = response.Ticket || {};
    const isRoundEnded = ticket.IsRoundEnded !== false; // default true if missing

    // Parse outcome from ticket
    let outcome = null;
    if (ticket.OutcomeJson) {
      try {
        outcome = typeof ticket.OutcomeJson === 'string'
          ? JSON.parse(ticket.OutcomeJson)
          : ticket.OutcomeJson;
      } catch (e) {
        outcome = ticket.OutcomeJson;
      }
    }

    // Parse game client state
    let gameState = null;
    if (ticket.GameClientState) {
      try {
        gameState = typeof ticket.GameClientState === 'string'
          ? JSON.parse(ticket.GameClientState)
          : ticket.GameClientState;
      } catch (e) {
        gameState = ticket.GameClientState;
      }
    }

    if (ticket.LastEngineState) {
      this.lastEngineState = ticket.LastEngineState;
    }

    this._emitBalanceUpdate();

    return {
      outcome: outcome,
      gameState: gameState,
      winAmount: ticket.TotalWinAmount || 0,
      isWin: ticket.IsWin || false,
      winType: ticket.WinType || null,
      winMultiplier: ticket.WinMultiplier || 0,
      balance: this.balance,
      realBalance: this.realBalance,
      bonusBalance: this.bonusBalance,
      roundId: ticket.RoundId || this.roundId,
      transactionId: ticket.TransactionId || null,
      totalBet: ticket.TotalBet || betAmount,
      isRoundEnded: isRoundEnded,
      hasFollowUp: ticket.HasFollowUp || false,
      followUpAction: ticket.FollowUpAction || null,
      featureTriggers: ticket.FeatureTriggers || null,
      jackpotContribution: ticket.JackpotContribution || 0,
      jackpotWin: ticket.JackpotWin || 0,
      balanceBefore: response.Balance ? response.Balance.BalanceBefore : null,
      balanceAfter: response.Balance ? response.Balance.BalanceAfter : null,
      ticket: ticket,
      raw: response
    };
  }

  /**
   * End the current game round (calls /Client/EndGame).
   *
   * @param {Object} [options] - Optional parameters
   * @param {boolean} [options.endSession] - Also end the session
   * @param {number} [options.ticketId] - Last ticket ID
   * @returns {Promise<GDKEndResult>}
   */
  async end(options = {}) {
    this._requireInit();

    if (!this.roundId) {
      throw new GDKError('No active round to end', -1, 0, 0);
    }

    const body = {
      RoundId: this.roundId,
      EndSession: options.endSession || false,
      TicketId: options.ticketId || 0
    };

    const response = await this._gdkPost('/Client/EndGame', body);
    this._checkStatus(response);

    // Update balance
    if (response.BalanceAfter) {
      this.balance = response.BalanceAfter.Balance || this.balance;
      this.realBalance = response.BalanceAfter.RealBalance || this.realBalance;
      this.bonusBalance = response.BalanceAfter.BonusBalance || this.bonusBalance;
    }

    const summary = response.Summary || {};
    const previousRoundId = this.roundId;

    // Clear round state
    this.roundId = null;
    this.lastEngineState = '';

    this._emitBalanceUpdate();
    if (this.onRoundEnd) {
      this.onRoundEnd(previousRoundId, summary);
    }

    return {
      balance: this.balance,
      realBalance: this.realBalance,
      bonusBalance: this.bonusBalance,
      summary: {
        roundId: summary.RoundId || previousRoundId,
        totalBet: summary.TotalBet || 0,
        totalWin: summary.TotalWin || 0,
        netPosition: summary.NetPosition || 0,
        totalSpins: summary.TotalSpins || 0,
        finalState: summary.FinalState || 'Completed',
        startTime: summary.StartTime || 0,
        endTime: summary.EndTime || 0,
        transactions: summary.Transactions || []
      }
    };
  }

  /**
   * Get current player balance (calls /Client/GetBalance).
   *
   * @returns {Promise<GDKBalanceResult>}
   */
  async getBalance() {
    this._requireToken();

    const body = {
      ClientToken: this.clientToken,
      PlayerTokenId: this.playerTokenId || 0,
      Rand: Date.now(),
      GameId: this.gameId
    };

    const response = await this._gdkPost('/Client/GetBalance', body);
    this._checkStatus(response);

    const balStatus = response.Status || {};
    this.balance = balStatus.Balance ?? response.Balance ?? 0;
    this.realBalance = balStatus.RealBalance ?? response.RealBalance ?? 0;
    this.bonusBalance = balStatus.BonusBalance ?? response.BonusBalance ?? 0;

    this._emitBalanceUpdate();

    return {
      balance: this.balance,
      realBalance: this.realBalance,
      bonusBalance: this.bonusBalance,
      currency: this.currency
    };
  }

  /**
   * Poll for pending notifications (calls /Client/Notify).
   * Used when PlaceBet returns ErrType=2.
   *
   * @returns {Promise<Object>}
   */
  async notify() {
    this._requireToken();

    const body = {
      ClientToken: this.clientToken,
      PlayerTokenId: this.playerTokenId || 0,
      Rand: Date.now()
    };

    const response = await this._gdkPost('/Client/Notify', body);
    this._checkStatus(response);

    return {
      hasNotifications: response.HasNotifications || false,
      pollIntervalSeconds: response.PollIntervalSeconds || 5,
      sessionActive: response.SessionActive !== false,
      balance: response.CurrentBalance || null,
      notifications: response.Notifications || [],
      realityCheck: response.RealityCheck || null,
      ticket: response.Ticket || null
    };
  }

  /**
   * Perform a non-financial action (calls /Client/Action).
   *
   * @param {string} actionType - Action type: "reality_check_ack", "set_autoplay", "panic_quit", etc.
   * @param {Object} [parameters] - Action-specific parameters
   * @returns {Promise<Object>}
   */
  async action(actionType, parameters = {}) {
    this._requireToken();

    const body = {
      ActionType: actionType,
      RoundId: this.roundId || null,
      Parameters: parameters,
      Stake: 0,
      LastEngineState: this.lastEngineState || '',
      ExtraData: '',
      Input: ''
    };

    const response = await this._gdkPost('/Client/Action', body);
    this._checkStatus(response);

    if (response.UpdatedBalance) {
      this.balance = response.UpdatedBalance.Balance || this.balance;
      this.realBalance = response.UpdatedBalance.RealBalance || this.realBalance;
      this.bonusBalance = response.UpdatedBalance.BonusBalance || this.bonusBalance;
    }

    return {
      actionProcessed: response.ActionProcessed || false,
      resultData: response.ResultData || {},
      balance: this.balance
    };
  }

  /**
   * Start a new round. Calls init() again to get a fresh round ID.
   * Use this after end() to begin a new game round.
   *
   * @param {Object} [options] - Same options as init()
   * @returns {Promise<GDKInitResult>}
   */
  async newRound(options = {}) {
    return await this.init(options);
  }

  // ============================================================
  // Private methods
  // ============================================================

  /**
   * Build the query string with auth tokens.
   * @returns {string}
   */
  _buildAuthQuery() {
    const params = new URLSearchParams();
    if (this.clientToken) {
      params.set('ClientToken', this.clientToken);
    }
    if (this.playerTokenId) {
      params.set('PlayerTokenId', String(this.playerTokenId));
    }
    return params.toString();
  }

  /**
   * Make a POST request to a GDK endpoint.
   * @param {string} path - Endpoint path (e.g., "/Client/LoadGame")
   * @param {Object} body - Request body
   * @returns {Promise<Object>} - Parsed JSON response
   */
  async _gdkPost(path, body) {
    const query = this._buildAuthQuery();
    const url = `${this.rgsBaseUrl}${path}?${query}`;

    return await this._fetchJSON(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
  }

  /**
   * Make a fetch request and parse JSON response.
   * @param {string} url - Full URL
   * @param {Object} options - Fetch options
   * @returns {Promise<Object>}
   */
  async _fetchJSON(url, options) {
    let response;
    try {
      response = await fetch(url, options);
    } catch (err) {
      throw new GDKError(
        `Network error: ${err.message}`,
        -1, 0, 0
      );
    }

    let data;
    try {
      data = await response.json();
    } catch (err) {
      throw new GDKError(
        `Invalid JSON response (HTTP ${response.status})`,
        -1, 0, 0
      );
    }

    return data;
  }

  /**
   * Check GDK Status for errors and throw if not success.
   * @param {Object} response - GDK response with Status field
   */
  _checkStatus(response) {
    if (!response.Status) {
      return; // No status envelope (e.g., REST auth response)
    }

    const status = response.Status;
    if (status.ErrCode !== 0) {
      throw new GDKError(
        status.ErrMessage || `GDK Error ${status.ErrCode}`,
        status.ErrCode,
        status.ErrType,
        status.UniqueErrorCode
      );
    }
  }

  /**
   * Update local balance from PlaceBet response.
   * @param {Object} response
   */
  _updateBalanceFromResponse(response) {
    // Try BalanceAfter first (most specific)
    if (response.BalanceAfter) {
      this.balance = response.BalanceAfter.Balance ?? this.balance;
      this.realBalance = response.BalanceAfter.RealBalance ?? this.realBalance;
      this.bonusBalance = response.BalanceAfter.BonusBalance ?? this.bonusBalance;
    }
    // Fall back to Status balance
    else if (response.Status) {
      this.balance = response.Status.Balance ?? this.balance;
      this.realBalance = response.Status.RealBalance ?? this.realBalance;
      this.bonusBalance = response.Status.BonusBalance ?? this.bonusBalance;
    }
  }

  /**
   * Poll /Client/Notify until ErrType != 2 or timeout.
   * @param {Object} initialResponse - The PlaceBet response with ErrType=2
   * @returns {Promise<GDKPlayResult>}
   */
  async _pollNotify(initialResponse) {
    const maxAttempts = 60; // 5 minutes max (60 * 5s)
    const intervalMs = 5000;

    for (let i = 0; i < maxAttempts; i++) {
      await this._sleep(intervalMs);

      const notifyResponse = await this.notify();

      // If notification resolved with a ticket, return as play result
      if (notifyResponse.ticket) {
        const ticket = notifyResponse.ticket;
        return {
          outcome: ticket.OutcomeJson ? JSON.parse(ticket.OutcomeJson) : null,
          gameState: ticket.GameClientState ? JSON.parse(ticket.GameClientState) : null,
          winAmount: ticket.TotalWinAmount || 0,
          isWin: ticket.IsWin || false,
          winType: ticket.WinType || null,
          winMultiplier: ticket.WinMultiplier || 0,
          balance: this.balance,
          realBalance: this.realBalance,
          bonusBalance: this.bonusBalance,
          roundId: ticket.RoundId || this.roundId,
          transactionId: ticket.TransactionId || null,
          totalBet: ticket.TotalBet || 0,
          isRoundEnded: ticket.IsRoundEnded !== false,
          hasFollowUp: ticket.HasFollowUp || false,
          followUpAction: ticket.FollowUpAction || null,
          ticket: ticket,
          raw: notifyResponse
        };
      }

      // Check if polling should stop (no longer ErrType=2)
      if (!notifyResponse.hasNotifications) {
        break;
      }
    }

    throw new GDKError('Notification polling timed out', -1, 2, 0);
  }

  /**
   * Sleep helper.
   * @param {number} ms
   * @returns {Promise<void>}
   */
  _sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  /**
   * Emit balance update callback.
   */
  _emitBalanceUpdate() {
    if (this.onBalanceUpdate) {
      this.onBalanceUpdate({
        balance: this.balance,
        realBalance: this.realBalance,
        bonusBalance: this.bonusBalance,
        currency: this.currency
      });
    }
  }

  /**
   * Ensure a client token is available.
   */
  _requireToken() {
    if (!this.clientToken) {
      throw new GDKError(
        'No client token. Call authenticate() or setTokens() first.',
        -1, 0, 0
      );
    }
  }

  /**
   * Ensure the client has been initialized.
   */
  _requireInit() {
    this._requireToken();
    if (!this.isInitialized) {
      throw new GDKError(
        'Client not initialized. Call init() first.',
        -1, 0, 0
      );
    }
  }
}

/**
 * GDK Error class with error code information.
 */
class GDKError extends Error {
  /**
   * @param {string} message - Error message
   * @param {number} errCode - GDK error code
   * @param {number} errType - GDK error type (0=Fatal, 1=Recoverable, 2=Notification)
   * @param {number} uniqueErrorCode - Detailed sub-code
   */
  constructor(message, errCode, errType, uniqueErrorCode) {
    super(message);
    this.name = 'GDKError';
    this.errCode = errCode;
    this.errType = errType;
    this.uniqueErrorCode = uniqueErrorCode;
  }

  /**
   * Whether this error is recoverable (show message to player).
   */
  get isRecoverable() {
    return this.errType === 1;
  }

  /**
   * Whether this error requires notification polling.
   */
  get isNotification() {
    return this.errType === 2;
  }

  /**
   * Whether this is an insufficient funds error.
   */
  get isInsufficientFunds() {
    return this.errCode === 4;
  }

  /**
   * Whether this is a session/token error.
   */
  get isSessionError() {
    return this.errCode === 2 || this.errCode === 8;
  }
}

// GDK Error Code Constants
GDKClient.ErrorCodes = {
  SUCCESS: 0,
  INTERNAL_ERROR: 1,
  INVALID_TOKEN: 2,
  PLAYER_NOT_FOUND: 3,
  INSUFFICIENT_FUNDS: 4,
  BET_LIMIT_EXCEEDED: 5,
  GAME_NOT_FOUND: 6,
  GAME_DISABLED: 7,
  SESSION_EXPIRED: 8,
  DUPLICATE_TRANSACTION: 9,
  INVALID_CURRENCY: 10,
  ROUND_NOT_FOUND: 11,
  ROUND_ALREADY_CLOSED: 12,
  INVALID_BET_AMOUNT: 13,
  PLAYER_BLOCKED: 14,
  JURISDICTION_RESTRICTED: 15,
  MAINTENANCE_MODE: 16,
  RATE_LIMIT_EXCEEDED: 17,
  INVALID_REQUEST: 18,
  WALLET_ERROR: 100,
  WALLET_TIMEOUT: 101,
  WALLET_UNAVAILABLE: 102,
  REGULATION_VIOLATION: 300,
  SERVICE_UNAVAILABLE: 1003
};

// Export for different module systems
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { GDKClient, GDKError };
}
if (typeof window !== 'undefined') {
  window.GDKClient = GDKClient;
  window.GDKError = GDKError;
}
