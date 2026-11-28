-- World 1-Time (World1Time) — 8-Bit Platformer Watch Face for RetroWatch (448x368)
-- Original pixel art & choreography inspired by classic 8-bit console platformers.

local SKY_COLOR = 0x5C94FC
local HUD_WHITE = 0xFCFCFC
local HUD_GOLD = 0xFFD84C
local HUD_SHADOW = 0x081838

local BLOCK_XS = { 24, 108, 236, 320 }
local BLOCK_BASE_Y = 96
local DIGIT_OFFSET_X = 16
local DIGIT_OFFSET_Y = 12
local GROUND_Y = 290
local HERO_HIT_Y = 176

local bgMap = nil
local cloudSprites = {}
local cloudXs = { 96.0, 348.0 }
local cloudYs = { 66.0, 68.0 }

local pipeSprite = nil
local chomperSprite = nil
local chomperTimer = 0.0
local chomperCurrentY = 264.0

local blockShadowSprites = {}
local blockSprites = {}
local digitSprites = {}
local blockBumpY = { 0.0, 0.0, 0.0, 0.0 }
local blockBumpVel = { 0.0, 0.0, 0.0, 0.0 }
local blockHitFlashTimer = { 0.0, 0.0, 0.0, 0.0 }
local blockHitShowing = { false, false, false, false }

local colonSprite = nil
local hudCoinSprite = nil

local coinPopSprite = nil
local coinPopActive = false
local coinPopX = 0.0
local coinPopY = 0.0
local coinPopVelY = 0.0

local sparkleSprite = nil
local sparkleActive = false
local sparkleTimer = 0.0
local sparkleX = 0.0
local sparkleY = 0.0

local heroSprite = nil
local heroX = 128.0
local heroY = GROUND_Y
local heroVelY = 0.0
local heroFacingRight = true
local heroCurrentAnim = ""
local heroState = "IDLE" -- IDLE | PATROL | RUN_TO_BLOCK | JUMP_UP | FALL_DOWN
local patrolTimer = 1.4
local patrolTargetX = 248.0

local punchQueue = {}
local activePunch = nil
local bonusScore = 0
local demoCursor = 4
local selectedBlock = 4

local displayedDigits = { 0, 0, 0, 0 }
local lastTargetDigits = { -1, -1, -1, -1 }
local lastPollSec = -1
local lastTouchDown = false

local hudLabels = {}
local lastStepsText = ""
local lastBatteryText = ""
local lastWorldText = ""
local cachedBatteryPct = 88
local cachedMonth = 11
local cachedDay = 26

-- Firmware Lua 5.3 intentionally omits standard `math` (uses `//` floor division & `Math.*`).
local function ifloor(x)
  return x // 1
end

local function iround(x)
  return (x + 0.5) // 1
end

local function absVal(x)
  return (x < 0) and -x or x
end

local function clampInt(v, lo, hi, fallback)
  local n = tonumber(v)
  if n == nil then
    return fallback
  end
  local iv = ifloor(n)
  if iv < lo then return lo end
  if iv > hi then return hi end
  return iv
end

local function moveTowards(current, target, maxDelta)
  local diff = target - current
  if absVal(diff) <= maxDelta then
    return target
  end
  return current + ((diff > 0) and maxDelta or -maxDelta)
end

local function createShadowedText(x, y, fgColor, initialText)
  local sh = TextBox.Create("nes_hud", x + 2, y + 2, 39, HUD_SHADOW, initialText)
  local fg = TextBox.Create("nes_hud", x, y, 40, fgColor, initialText)
  return { shadow = sh, fg = fg, current = initialText }
end

local function updateShadowedText(pair, newText)
  if pair ~= nil and pair.current ~= newText then
    TextBox.SetText(pair.shadow, newText)
    TextBox.SetText(pair.fg, newText)
    pair.current = newText
  end
end

local function setHeroAnim(animName, shouldLoop)
  if heroCurrentAnim == animName then
    return
  end
  heroCurrentAnim = animName
  Sprite.SetAnimation(heroSprite, animName)
  if shouldLoop then
    Sprite.Play(heroSprite, animName)
  else
    Sprite.Stop(heroSprite)
  end
end

local function setDigitGraphic(index, digitVal)
  local clamped = ifloor(tonumber(digitVal) or 0) % 10
  if clamped < 0 then
    clamped = 0
  end
  displayedDigits[index] = clamped
  local anim = "dig_" .. tostring(clamped)
  Sprite.SetAnimation(digitSprites[index], anim)
  Sprite.Stop(digitSprites[index])
end

local function computeTimeDigits(hours, minutes)
  local h = ifloor(tonumber(hours) or 0) % 24
  local m = ifloor(tonumber(minutes) or 0) % 60
  return {
    h // 10,
    h % 10,
    m // 10,
    m % 10,
  }
end

local function isJsNull(v)
  return v == nil or (js ~= nil and v == js.null)
end

local function readBatteryPercent()
  if Battery ~= nil and type(Battery.GetChargeState) == "function" then
    local state = Battery.GetChargeState()
    if not isJsNull(state) then
      local pct = tonumber(state.battery_percent)
      if pct ~= nil then
        if pct < 0 then pct = 0 end
        if pct > 100 then pct = 100 end
        return iround(pct)
      end
    end
  end
  return 88
end

local function enqueuePunch(blockIndex, newDigit)
  -- Coalesce into in-flight punch if hero hasn't struck the block apex yet
  if activePunch ~= nil and activePunch.index == blockIndex
    and (heroState == "RUN_TO_BLOCK" or heroState == "JUMP_UP") then
    activePunch.digit = newDigit
    return
  end
  -- Coalesce if this block is already queued so rapid changes stay crisp
  for i = 1, #punchQueue do
    if punchQueue[i].index == blockIndex then
      punchQueue[i].digit = newDigit
      return
    end
  end
  punchQueue[#punchQueue + 1] = {
    index = blockIndex,
    digit = newDigit,
  }
end

-- Public helper for deterministic automated tests & interactive inspection
function TriggerBlockPunch(target)
  local h = Time.Hours()
  local m = Time.Minutes()
  local live = computeTimeDigits(h, m)
  if target == "all" or target == 0 then
    for i = 1, 4 do
      enqueuePunch(i, live[i])
    end
    return
  end
  local idx = tonumber(target)
  if idx == nil or idx < 1 or idx > 4 then
    idx = demoCursor
    demoCursor = (demoCursor % 4) + 1
  else
    idx = ifloor(idx)
  end
  selectedBlock = idx
  enqueuePunch(idx, live[idx])
end

function GetWatchDebugState()
  return {
    heroState = heroState,
    heroX = heroX,
    heroY = heroY,
    chomperY = chomperCurrentY,
    selectedBlock = selectedBlock,
    queueLength = #punchQueue,
    bonusScore = bonusScore,
    d1 = displayedDigits[1],
    d2 = displayedDigits[2],
    d3 = displayedDigits[3],
    d4 = displayedDigits[4],
    bump1 = blockBumpY[1],
    bump2 = blockBumpY[2],
    bump3 = blockBumpY[3],
    bump4 = blockBumpY[4],
    coinPopActive = coinPopActive,
    sparkleActive = sparkleActive,
    battery = cachedBatteryPct,
    batteryText = lastBatteryText,
    worldText = lastWorldText,
    stepsText = lastStepsText,
  }
end

local function refreshHudStrings(hours, minutes, seconds)
  -- Deterministic daily step progress + interactive block-punch bonus
  local h = ifloor(tonumber(hours) or 0) % 24
  local m = ifloor(tonumber(minutes) or 0) % 60
  local s = ifloor(tonumber(seconds) or 0) % 60
  local dayMinutes = (h * 60) + m
  local baseSteps = (dayMinutes * 8) + (s % 10)
  local totalSteps = (baseSteps + bonusScore) % 1000000
  local stepsStr = string.format("%06d", totalSteps)
  if stepsStr ~= lastStepsText then
    lastStepsText = stepsStr
    updateShadowedText(hudLabels.stepsVal, stepsStr)
  end

  local batStr = string.format("%d%%", cachedBatteryPct)
  if batStr ~= lastBatteryText then
    lastBatteryText = batStr
    updateShadowedText(hudLabels.coinVal, batStr)
  end

  local worldStr = string.format("%02d-%02d", cachedMonth, cachedDay)
  if worldStr ~= lastWorldText then
    lastWorldText = worldStr
    updateShadowedText(hudLabels.worldVal, worldStr)
  end
end

local function triggerApexImpact(punch)
  local idx = punch.index
  setDigitGraphic(idx, punch.digit)

  blockBumpY[idx] = -2.0
  blockBumpVel[idx] = -230.0
  blockHitFlashTimer[idx] = 0.24
  if not blockHitShowing[idx] then
    blockHitShowing[idx] = true
    Sprite.SetAnimation(blockSprites[idx], "blk_hit")
    Sprite.Stop(blockSprites[idx])
  end

  -- Launch spinning coin pop above the punched block
  coinPopActive = true
  coinPopX = BLOCK_XS[idx] + 26.0
  coinPopY = BLOCK_BASE_Y - 22.0
  coinPopVelY = -255.0
  Sprite.SetXYZ(coinPopSprite, coinPopX, coinPopY, 35)
  Sprite.Play(coinPopSprite, "coin_pop")
  Sprite.SetVisible(coinPopSprite, true)

  bonusScore = bonusScore + 100
end

local function isKeyHit(keyCode)
  return keyCode ~= nil and Input.IsKeyPressed(keyCode) == true
end

local function pollInputs()
  if Input == nil then
    return
  end
  if type(Input.IsKeyPressed) == "function" and Keys ~= nil then
    if isKeyHit(Keys.Select) then
      TriggerBlockPunch("all")
      return
    end
    if isKeyHit(Keys.Left) then
      selectedBlock = ((selectedBlock - 2) % 4) + 1
      demoCursor = (selectedBlock % 4) + 1
      TriggerBlockPunch(selectedBlock)
      return
    end
    if isKeyHit(Keys.Right) then
      selectedBlock = (selectedBlock % 4) + 1
      demoCursor = (selectedBlock % 4) + 1
      TriggerBlockPunch(selectedBlock)
      return
    end
    if isKeyHit(Keys.A) or isKeyHit(Keys.B)
      or isKeyHit(Keys.Up) or isKeyHit(Keys.Start) then
      TriggerBlockPunch(nil)
      return
    end
  end

  if type(Input.GetTouch) == "function" then
    local r1, r2, r3 = Input.GetTouch()
    local tx, ty, down = r1, r2, r3
    if not isJsNull(r1) and (type(r1) == "table" or (r2 == nil and type(r1) == "userdata")) then
      tx = r1.x or r1[1]
      ty = r1.y or r1[2]
      down = r1.down
      if isJsNull(down) then down = r1.pressed end
      if isJsNull(down) then down = r1.touched end
    end
    local isDown = (down == true) or (tonumber(down) ~= nil and tonumber(down) > 0)
    if isDown and not lastTouchDown then
      -- Tap directly on a prize block to punch that exact block, else cycle
      local hitIdx = nil
      local numX = tonumber(tx)
      local numY = tonumber(ty)
      if numX ~= nil and numY ~= nil and numY >= 72 and numY <= 200 then
        for i = 1, 4 do
          if numX >= BLOCK_XS[i] - 8 and numX <= BLOCK_XS[i] + 80 then
            hitIdx = i
            break
          end
        end
      end
      TriggerBlockPunch(hitIdx)
    end
    lastTouchDown = isDown
  end
end

function Setup()
  System.SetClearColor(SKY_COLOR)

  bgMap = TileMap.Load("Maps/world1_bg.d2m")

  for i = 1, 2 do
    local c = Sprite.Create("w1_cloud")
    Sprite.SetAnimation(c, "cloud")
    Sprite.Stop(c)
    Sprite.SetXYZ(c, iround(cloudXs[i]), iround(cloudYs[i]), 5)
    cloudSprites[i] = c
  end

  chomperSprite = Sprite.Create("w1_chomper")
  Sprite.Play(chomperSprite, "chomper")
  chomperCurrentY = 264.0
  Sprite.SetXYZ(chomperSprite, 381, 264, 15)

  pipeSprite = Sprite.Create("w1_pipe")
  Sprite.SetAnimation(pipeSprite, "pipe_fg")
  Sprite.Stop(pipeSprite)
  Sprite.SetXYZ(pipeSprite, 366, 252, 20)

  local initHours = Time.Hours()
  local initMinutes = Time.Minutes()
  local initSeconds = clampInt(Time.Seconds(), 0, 59, 0)
  cachedMonth = clampInt(Time.Month(), 1, 12, 1)
  cachedDay = clampInt(Time.Day(), 1, 31, 1)
  cachedBatteryPct = readBatteryPercent()
  lastPollSec = initSeconds

  local initDigits = computeTimeDigits(initHours, initMinutes)
  for i = 1, 4 do
    lastTargetDigits[i] = initDigits[i]

    local sh = Sprite.Create("w1_block_shadow")
    Sprite.SetAnimation(sh, "blk_shdw")
    Sprite.Stop(sh)
    Sprite.SetXYZ(sh, BLOCK_XS[i] + 4, BLOCK_BASE_Y + 6, 30)
    blockShadowSprites[i] = sh

    local blk = Sprite.Create("w1_prize_block")
    Sprite.SetAnimation(blk, "blk_idle")
    Sprite.Stop(blk)
    Sprite.SetXYZ(blk, BLOCK_XS[i], BLOCK_BASE_Y, 32)
    blockSprites[i] = blk

    local dg = Sprite.Create("w1_digit")
    digitSprites[i] = dg
    setDigitGraphic(i, initDigits[i])
    Sprite.SetXYZ(dg, BLOCK_XS[i] + DIGIT_OFFSET_X, BLOCK_BASE_Y + DIGIT_OFFSET_Y, 34)
  end

  colonSprite = Sprite.Create("w1_colon")
  Sprite.Play(colonSprite, "colon_idle")
  Sprite.SetXYZ(colonSprite, 200, 112, 32)

  coinPopSprite = Sprite.Create("w1_coin_pop")
  Sprite.SetAnimation(coinPopSprite, "coin_pop")
  Sprite.Stop(coinPopSprite)
  Sprite.SetXYZ(coinPopSprite, 0, 0, 35)
  Sprite.SetVisible(coinPopSprite, false)

  sparkleSprite = Sprite.Create("w1_sparkle")
  Sprite.SetAnimation(sparkleSprite, "sparkle")
  Sprite.Stop(sparkleSprite)
  Sprite.SetXYZ(sparkleSprite, 0, 0, 35)
  Sprite.SetVisible(sparkleSprite, false)

  heroSprite = Sprite.Create("w1_hero")
  heroX = 128.0
  heroY = GROUND_Y
  Sprite.SetXYZ(heroSprite, iround(heroX), iround(heroY), 36)
  setHeroAnim("h_idl_r", true)

  hudLabels.stepsHdr = createShadowedText(20, 12, HUD_WHITE, "STEPS")
  hudLabels.stepsVal = createShadowedText(20, 30, HUD_WHITE, "000000")
  hudLabels.coinHdr = createShadowedText(184, 12, HUD_GOLD, "COIN")
  hudLabels.coinVal = createShadowedText(200, 30, HUD_WHITE, "88%")
  hudLabels.worldHdr = createShadowedText(308, 12, HUD_WHITE, "WORLD")
  hudLabels.worldVal = createShadowedText(316, 30, HUD_WHITE, "11-26")

  hudCoinSprite = Sprite.Create("w1_hud_coin")
  Sprite.Play(hudCoinSprite, "hud_coin")
  Sprite.SetXYZ(hudCoinSprite, 184, 30, 40)

  refreshHudStrings(initHours, initMinutes, initSeconds)
end

function Update(delta_t)
  local dtMs = tonumber(delta_t) or 16.67
  if dtMs < 0 then dtMs = 0 end
  if dtMs > 100 then dtMs = 100 end
  local dt = dtMs / 1000.0

  TileMap.DrawLayer(bgMap, 0, 0, 0, 0)

  local hours = Time.Hours()
  local minutes = Time.Minutes()
  local seconds = clampInt(Time.Seconds(), 0, 59, 0)

  -- Detect any HH:MM digit rollover and queue hero block-punches left-to-right
  local targetDigits = computeTimeDigits(hours, minutes)
  for i = 1, 4 do
    if targetDigits[i] ~= lastTargetDigits[i] then
      lastTargetDigits[i] = targetDigits[i]
      enqueuePunch(i, targetDigits[i])
    end
  end

  if seconds ~= lastPollSec then
    lastPollSec = seconds
    cachedMonth = clampInt(Time.Month(), 1, 12, 1)
    cachedDay = clampInt(Time.Day(), 1, 31, 1)
    cachedBatteryPct = readBatteryPercent()
  end
  refreshHudStrings(hours, minutes, seconds)

  pollInputs()

  -- 1. Gentle cloud drift across the 8-bit sky
  for i = 1, 2 do
    local speed = (i == 1) and 8.5 or 6.0
    cloudXs[i] = cloudXs[i] + speed * dt
    if cloudXs[i] > 456.0 then
      cloudXs[i] = -80.0
    end
    Sprite.SetXYZ(cloudSprites[i], iround(cloudXs[i]), iround(cloudYs[i]), 5)
  end

  -- 2. Colon subtle seconds pulse
  local colonBob = ((seconds % 2) == 0) and 0 or -2
  Sprite.SetXYZ(colonSprite, 200, 112 + colonBob, 32)

  -- 3. Spotted chomper plant peek/chomp/retract inside right warp pipe (smoothly ducks when hero approaches)
  chomperTimer = chomperTimer + dt
  local cycle = chomperTimer % 9.0
  local heroNearPipe = (heroX > 292.0)
  local desiredChomperY = 264.0
  if not heroNearPipe then
    if cycle < 1.6 then
      desiredChomperY = 264.0 - (cycle / 1.6) * 56.0
    elseif cycle < 4.4 then
      desiredChomperY = 208.0
    elseif cycle < 6.0 then
      desiredChomperY = 208.0 + ((cycle - 4.4) / 1.6) * 56.0
    else
      desiredChomperY = 264.0
    end
  end
  local chomperRate = heroNearPipe and 180.0 or 42.0
  chomperCurrentY = moveTowards(chomperCurrentY, desiredChomperY, chomperRate * dt)
  Sprite.SetXYZ(chomperSprite, 381, iround(chomperCurrentY), 15)

  -- 4. Prize block spring bounce & hit flash recovery
  for i = 1, 4 do
    if blockBumpY[i] < 0.0 or blockBumpVel[i] ~= 0.0 then
      blockBumpY[i] = blockBumpY[i] + blockBumpVel[i] * dt
      blockBumpVel[i] = blockBumpVel[i] + 1150.0 * dt
      if blockBumpY[i] >= 0.0 then
        blockBumpY[i] = 0.0
        blockBumpVel[i] = 0.0
      end
    end

    if blockHitFlashTimer[i] > 0.0 then
      blockHitFlashTimer[i] = blockHitFlashTimer[i] - dt
      if blockHitFlashTimer[i] <= 0.0 and blockHitShowing[i] then
        blockHitShowing[i] = false
        Sprite.SetAnimation(blockSprites[i], "blk_idle")
        Sprite.Stop(blockSprites[i])
      end
    end

    local by = iround(BLOCK_BASE_Y + blockBumpY[i])
    local sy = iround(BLOCK_BASE_Y + 6 + (blockBumpY[i] * 0.5))
    Sprite.SetXYZ(blockShadowSprites[i], BLOCK_XS[i] + 4, sy, 30)
    Sprite.SetXYZ(blockSprites[i], BLOCK_XS[i], by, 32)
    Sprite.SetXYZ(digitSprites[i], BLOCK_XS[i] + DIGIT_OFFSET_X, by + DIGIT_OFFSET_Y, 34)
  end

  -- 5. Spinning coin pop & star sparkle burst above punched block
  if coinPopActive then
    coinPopY = coinPopY + coinPopVelY * dt
    coinPopVelY = coinPopVelY + 780.0 * dt
    Sprite.SetXYZ(coinPopSprite, iround(coinPopX), iround(coinPopY), 35)
    if coinPopVelY > 140.0 then
      coinPopActive = false
      Sprite.SetVisible(coinPopSprite, false)
      sparkleActive = true
      sparkleTimer = 0.32
      sparkleX = coinPopX - 12.0
      sparkleY = coinPopY - 8.0
      Sprite.SetXYZ(sparkleSprite, iround(sparkleX), iround(sparkleY), 35)
      Sprite.Play(sparkleSprite, "sparkle")
      Sprite.SetVisible(sparkleSprite, true)
    end
  end

  if sparkleActive then
    sparkleTimer = sparkleTimer - dt
    if sparkleTimer <= 0.0 then
      sparkleActive = false
      Sprite.SetVisible(sparkleSprite, false)
    end
  end

  -- 6. Capped Pixel Runner state machine (Punch Queue + Calm Patrol)
  if activePunch == nil and #punchQueue > 0 and (heroState == "IDLE" or heroState == "PATROL") then
    activePunch = table.remove(punchQueue, 1)
    heroState = "RUN_TO_BLOCK"
  end

  if heroState == "RUN_TO_BLOCK" and activePunch ~= nil then
    local targetX = BLOCK_XS[activePunch.index] + 20.0
    local diff = targetX - heroX
    local runSpeed = 235.0
    if absVal(diff) <= runSpeed * dt + 1.5 then
      heroX = targetX
      heroY = GROUND_Y
      heroVelY = -560.0
      heroState = "JUMP_UP"
      setHeroAnim(heroFacingRight and "h_jmp_r" or "h_jmp_l", false)
    else
      heroFacingRight = (diff >= 0)
      heroX = heroX + ((diff >= 0) and 1.0 or -1.0) * runSpeed * dt
      setHeroAnim(heroFacingRight and "h_run_r" or "h_run_l", true)
    end
  elseif heroState == "JUMP_UP" then
    heroY = heroY + heroVelY * dt
    heroVelY = heroVelY + 1320.0 * dt
    if heroY <= HERO_HIT_Y or heroVelY >= 0.0 then
      heroY = HERO_HIT_Y
      heroVelY = 95.0
      if activePunch ~= nil then
        triggerApexImpact(activePunch)
        activePunch = nil
        refreshHudStrings(hours, minutes, seconds)
      end
      heroState = "FALL_DOWN"
    end
  elseif heroState == "FALL_DOWN" then
    heroY = heroY + heroVelY * dt
    heroVelY = heroVelY + 1380.0 * dt
    if heroY >= GROUND_Y then
      heroY = GROUND_Y
      heroVelY = 0.0
      if #punchQueue > 0 then
        activePunch = table.remove(punchQueue, 1)
        heroState = "RUN_TO_BLOCK"
      else
        heroState = "IDLE"
        patrolTimer = 1.6
        setHeroAnim(heroFacingRight and "h_idl_r" or "h_idl_l", true)
      end
    end
  elseif heroState == "IDLE" then
    patrolTimer = patrolTimer - dt
    if patrolTimer <= 0.0 then
      -- Pick a calm stroll waypoint along the bricks away from the pipe
      local waypoints = { 44.0, 128.0, 212.0, 286.0 }
      local nextIdx = ((seconds + ifloor(heroX)) % #waypoints) + 1
      patrolTargetX = waypoints[nextIdx]
      if absVal(patrolTargetX - heroX) < 24.0 then
        patrolTargetX = (heroX < 170.0) and 264.0 or 68.0
      end
      heroState = "PATROL"
    end
  elseif heroState == "PATROL" then
    local diff = patrolTargetX - heroX
    local walkSpeed = 62.0
    if absVal(diff) <= walkSpeed * dt + 1.0 then
      heroX = patrolTargetX
      heroState = "IDLE"
      patrolTimer = 2.4 + (seconds % 3) * 0.6
      setHeroAnim(heroFacingRight and "h_idl_r" or "h_idl_l", true)
    else
      heroFacingRight = (diff >= 0)
      heroX = heroX + ((diff >= 0) and 1.0 or -1.0) * walkSpeed * dt
      setHeroAnim(heroFacingRight and "h_run_r" or "h_run_l", true)
    end
  end

  Sprite.SetXYZ(heroSprite, iround(heroX), iround(heroY), 36)
end
