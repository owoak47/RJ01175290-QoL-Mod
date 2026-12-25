/*:
 * @target MZ
 * @plugindesc 自用便利輔助：武器低耐久預警、傳說／未收集掉落提醒、商店未收集標記（只讀）。
 * @help
 * 1. 主武器耐久 <= 20% 顯示黃色提醒，<= 10% 顯示紅色警示並響一聲提示音。
 * 2. 地面出現傳說裝備或圖鑑未收集的新物品時，右側顯示方向與距離提醒。
 * 3. 商店列表在圖鑑尚未收錄的商品旁標註「[未收集]」。
 * 可在控制台透過 LocalQolAssist.durabilityWarn / dropAlert / shopUncollectedTag 分別開關。
 */
(() => {
    "use strict";

    const cfg = window.LocalQolAssist = {
        durabilityWarn: true,
        dropAlert: true,
        shopUncollectedTag: true
    };

    function itemTypeInfo(item) {
        if (!item) return null;
        if (DataManager.isWeapon(item)) return { type: "weapon", baseId: item.baseItemId || item.id };
        if (DataManager.isArmor(item)) return { type: "armor", baseId: item.baseItemId || item.id };
        if (DataManager.isItem(item)) return { type: "item", baseId: item.baseItemId || item.id };
        return null;
    }

    function isCompendiumItem(item) {
        if (!item || !item.name?.trim() || !(item.iconIndex > 0)) return false;
        if (/<excludeFromCompendium>/i.test(item.note || "")) return false;
        return true;
    }

    function isUncollected(item) {
        if (!isCompendiumItem(item)) return false;
        const info = itemTypeInfo(item);
        if (!info) return false;
        const { type, baseId } = info;
        if ($gameSystem.hasCollectedItem?.(type, baseId)) return false;
        if ($gameSystem._collectedItems?.[type]?.[baseId]) return false;
        if (type !== "item" && ($gameSystem.independentEquipCollectionCount?.(type, baseId) || 0) > 0) return false;
        if ($gameParty.hasItem(item, true)) return false;
        return true;
    }

    function isLegendary(item) {
        const note = item?.note || "";
        return /<Loot Pool:\s*Legendary>/i.test(note) || /<颜色:\s*13>/.test(note);
    }

    function cleanName(item) {
        return String(item?.name || "")
            .replace(/\\c\[\d+\]|\\i\[\d+\]|\\fs\[\d+\]|\\cc\[[^\]]*\]/gi, "")
            .trim();
    }

    function directionText(dx, dy) {
        if (Math.hypot(dx, dy) < 2) return "就在身旁";
        const h = Math.abs(dx) > Math.abs(dy) * 0.45 ? (dx > 0 ? "東" : "西") : "";
        const v = Math.abs(dy) > Math.abs(dx) * 0.45 ? (dy > 0 ? "南" : "北") : "";
        const arrows = { 東: "→", 西: "←", 南: "↓", 北: "↑", 東南: "↘", 西南: "↙", 東北: "↗", 西北: "↖" };
        return `${arrows[h + v] || ""} ${h + v}方`.trim();
    }

    function resolveDropEvent(event) {
        if (!event || event._erased) return null;
        const mapId = $gameMap.mapId();
        const eid = event.eventId();
        const itemId = event._dropItemId || $gameSelfVariables?.value([mapId, eid, "dropsId"]) || 0;
        if (!itemId) return null;
        let itemType = event._dropItemType;
        if (itemType === undefined || itemType === null) {
            const raw = $gameSelfVariables?.value([mapId, eid, "dropsType"]) || 0;
            itemType = raw > 0 ? raw : 0;
        }
        // dingk_LootTables uses 1/2/3 in some paths and 0/1/2 in others; handle both cleanly
        if (itemType === 1 && $dataItems?.[itemId] && !$dataWeapons?.[itemId]?.baseItemId) {
            return $dataItems[itemId];
        }
        if (itemType === 0) return $dataItems?.[itemId] || null;
        if (itemType === 1) return $dataItems?.[itemId] || $dataWeapons?.[itemId] || null;
        if (itemType === 2) return $dataWeapons?.[itemId] || $dataArmors?.[itemId] || null;
        if (itemType === 3) return $dataArmors?.[itemId] || null;
        return null;
    }

    // 1. 武器低耐久醒目預警 HUD
    class DurabilityWarnSprite extends Sprite {
        constructor() {
            super(new Bitmap(460, 44));
            this._ticks = 0;
            this._sig = "";
            this._warnedWeaponKey = "";
            this.visible = false;
        }

        update() {
            super.update();
            if (!cfg.durabilityWarn || !(SceneManager._scene instanceof Scene_Map) || $gameMessage?.isBusy()) {
                this.visible = false;
                return;
            }
            if (this._ticks-- > 0) {
                if (this.visible && this._critical) {
                    this.opacity = 185 + Math.floor(70 * Math.sin(Graphics.frameCount * 0.25));
                }
                return;
            }
            this._ticks = 10;
            const weapon = $gameParty?.leader?.()?.equips?.()?.[0];
            if (!weapon || !DataManager.isWeapon(weapon) || !(weapon.durMax > 0)) {
                this.visible = false;
                this._sig = "";
                this._warnedWeaponKey = "";
                return;
            }
            const dur = Math.max(0, Number(weapon.durability) || 0);
            const ratio = dur / weapon.durMax;
            if (ratio > 0.2) {
                this.visible = false;
                this._sig = "";
                this._warnedWeaponKey = "";
                return;
            }
            const pct = Math.floor(ratio * 100);
            const critical = ratio <= 0.1;
            this._critical = critical;
            const warnKey = `${weapon.id}:${critical ? "crit" : "low"}`;
            if (critical && this._warnedWeaponKey !== warnKey) {
                this._warnedWeaponKey = warnKey;
                try { SoundManager.playBuzzer(); } catch {}
            } else if (!critical && !this._warnedWeaponKey) {
                this._warnedWeaponKey = warnKey;
            }
            const text = `${critical ? "⚠ 武器即將損毀" : "⚠ 武器耐久偏低"}：${cleanName(weapon)} ${dur}/${weapon.durMax} (${pct}%)`;
            const sig = `${critical ? 1 : 0}|${text}`;
            this.x = Math.floor((Graphics.width - 460) / 2);
            this.y = 14;
            this.visible = true;
            if (!critical) this.opacity = 240;
            if (sig === this._sig) return;
            this._sig = sig;
            const bmp = this.bitmap;
            bmp.clear();
            bmp.fillRect(0, 0, 460, 44, critical ? "rgba(95, 14, 18, 0.90)" : "rgba(56, 38, 10, 0.86)");
            bmp.fontFace = $gameSystem.mainFontFace();
            bmp.fontSize = 20;
            bmp.outlineWidth = 4;
            bmp.textColor = critical ? "#ff9ea8" : "#ffe184";
            bmp.drawText(text, 10, 4, 440, 36, "center");
        }

        destroy() {
            const bmp = this.bitmap;
            super.destroy();
            bmp.destroy();
        }
    }

    // 2. 地面傳說／未收集掉落物提醒 HUD
    class DropAlertSprite extends Sprite {
        constructor() {
            super(new Bitmap(420, 140));
            this._ticks = 0;
            this._sig = "";
            this.visible = false;
        }

        update() {
            super.update();
            if (!cfg.dropAlert || !(SceneManager._scene instanceof Scene_Map) || $gameMessage?.isBusy() || !$gameMap) {
                this.visible = false;
                return;
            }
            if (this._ticks-- > 0) return;
            this._ticks = 20;

            const alerts = [];
            for (const ev of $gameMap.events()) {
                const item = resolveDropEvent(ev);
                if (!item) continue;
                const leg = isLegendary(item);
                const uncol = isUncollected(item);
                if (!leg && !uncol) continue;
                const dx = $gameMap.deltaX(ev._realX, $gamePlayer._realX);
                const dy = $gameMap.deltaY(ev._realY, $gamePlayer._realY);
                const dist = Math.hypot(dx, dy);
                alerts.push({
                    priority: (leg ? 2 : 0) + (uncol ? 1 : 0),
                    dist,
                    tag: leg && uncol ? "★傳說・未收集" : leg ? "★傳說" : "★未收集",
                    name: cleanName(item),
                    dir: directionText(dx, dy),
                    color: leg ? "#ffd966" : "#9dffb0"
                });
            }

            if (!alerts.length) {
                this.visible = false;
                this._sig = "";
                return;
            }

            alerts.sort((a, b) => b.priority - a.priority || a.dist - b.dist);
            const shown = alerts.slice(0, 3);
            const sig = shown.map(a => `${a.tag}|${a.name}|${a.dir}|${Math.ceil(a.dist)}`).join(";");
            this.x = Math.max(0, Graphics.width - 432);
            this.y = 376;
            this.visible = true;
            if (sig === this._sig) return;
            this._sig = sig;

            const h = shown.length * 32 + 38;
            const bmp = this.bitmap;
            bmp.clear();
            bmp.fillRect(0, 0, 420, h, "rgba(18, 22, 28, 0.88)");
            bmp.fontFace = $gameSystem.mainFontFace();
            bmp.fontSize = 18;
            bmp.outlineWidth = 3;
            bmp.textColor = "#ffe58c";
            bmp.drawText(`地面重點掉落（共 ${alerts.length} 件）`, 12, 6, 396, 26, "left");
            shown.forEach((a, i) => {
                bmp.textColor = a.color;
                const distLabel = a.dir === "就在身旁" ? a.dir : `${a.dir} ${Math.ceil(a.dist)}格`;
                bmp.drawText(`${a.tag} ${a.name} · ${distLabel}`, 12, 34 + i * 32, 396, 28, "left");
            });
        }

        destroy() {
            const bmp = this.bitmap;
            super.destroy();
            bmp.destroy();
        }
    }

    const createDisplay = Scene_Map.prototype.createDisplayObjects;
    Scene_Map.prototype.createDisplayObjects = function() {
        createDisplay.apply(this, arguments);
        this._localDurabilityWarn = new DurabilityWarnSprite();
        this._localDropAlert = new DropAlertSprite();
        this.addChild(this._localDurabilityWarn);
        this.addChild(this._localDropAlert);
    };

    // 3. 商店列表標註 [未收集]
    const drawShopItem = Window_ShopBuy.prototype.drawItem;
    Window_ShopBuy.prototype.drawItem = function(index) {
        drawShopItem.apply(this, arguments);
        if (!cfg.shopUncollectedTag) return;
        const item = this.itemAt(index);
        if (!item || !isUncollected(item)) return;
        const rect = this.itemLineRect(index);
        const priceWidth = this.priceWidth();
        const tagWidth = 84;
        const tagX = rect.x + rect.width - priceWidth - tagWidth - 6;
        if (tagX <= rect.x + 40) return;
        this.resetFontSettings();
        this.contents.fontSize = 16;
        this.changeTextColor("#ffd966");
        this.drawText("[未收集]", tagX, rect.y, tagWidth, "right");
        this.resetFontSettings();
    };
})();
