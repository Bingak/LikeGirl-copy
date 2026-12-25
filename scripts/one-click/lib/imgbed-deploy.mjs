#!/usr/bin/env node
/**
 * LoveNest · CloudFlare-ImgBed 一键部署器（Windows 本地 CLI）
 *
 * 做四件事：登录 GitHub → 准备个人 fork → 用 Cloudflare API 准备 KV/D1 →
 * 写入 GitHub Actions Secrets 并等待官方 deploy-worker.yml 部署完成。
 *
 * 不在本机保存 GitHub / Cloudflare 凭据；state.json 只保存非敏感的资源 ID 和进度。
 * 仅依赖 Node.js 20+ 内置模块，不需要全局安装 wrangler / gh / npm 包。
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import readline from 'node:readline/promises';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';

const VERSION = '1.0.0';
const DEFAULT_UPSTREAM = 'Bingak/CloudFlare-ImgBed';
const RELATED_UPSTREAMS = new Set(['Bingak/CloudFlare-ImgBed', 'MarSeventh/CloudFlare-ImgBed']);
const DEFAULT_WORKER_NAME = 'love-imgbed';
const DEFAULT_GITHUB_API = 'https://api.github.com';
const DEFAULT_CLOUDFLARE_API = 'https://api.cloudflare.com/client/v4';
const DEFAULT_GH_DEVICE_CLIENT_ID = '178c6fc778ccc68e1d6a'; // GitHub CLI 的公开 OAuth client id；可用 GITHUB_OAUTH_CLIENT_ID 覆盖
const WORKFLOW_FILE = 'deploy-worker.yml';
const D1_SCHEMA_VERSION = 'cloudflare-imgbed-2.7.9-init-sql-v1';
const __filename = fileURLToPath(import.meta.url);
const STATE_VERSION = 1;

// 由维护脚本在发布前替换为 TweetNaCl 1.0.3 (public domain) 的压缩源码。
// 仅用于 GitHub Actions Secrets API 要求的 libsodium sealed box 加密。
const TWEETNACL_BASE64 = 'IWZ1bmN0aW9uKGkpeyJ1c2Ugc3RyaWN0Ijt2YXIgbT1mdW5jdGlvbihyLG4pe3RoaXMuaGk9MHxyLHRoaXMubG89MHxufSx2PWZ1bmN0aW9uKHIpe3ZhciBuLGU9bmV3IEZsb2F0NjRBcnJheSgxNik7aWYocilmb3Iobj0wO248ci5sZW5ndGg7bisrKWVbbl09cltuXTtyZXR1cm4gZX0sYT1mdW5jdGlvbigpe3Rocm93IG5ldyBFcnJvcigibm8gUFJORyIpfSxvPW5ldyBVaW50OEFycmF5KDE2KSxlPW5ldyBVaW50OEFycmF5KDMyKTtlWzBdPTk7dmFyIGM9digpLHc9dihbMV0pLGc9dihbNTYxMjksMV0pLHk9dihbMzA4ODMsNDk1MywxOTkxNCwzMDE4Nyw1NTQ2NywxNjcwNSwyNjM3LDExMiw1OTU0NCwzMDU4NSwxNjUwNSwzNjAzOSw2NTEzOSwxMTExOSwyNzg4NiwyMDk5NV0pLGw9dihbNjE3ODUsOTkwNiwzOTgyOCw2MDM3NCw0NTM5OCwzMzQxMSw1Mjc0LDIyNCw1MzU1Miw2MTE3MSwzMzAxMCw2NTQyLDY0NzQzLDIyMjM5LDU1NzcyLDkyMjJdKSx0PXYoWzU0NTU0LDM2NjQ1LDExNjE2LDUxNTQyLDQyOTMwLDM4MTgxLDUxMDQwLDI2OTI0LDU2NDEyLDY0OTgyLDU3OTA1LDQ5MzE2LDIxNTAyLDUyNTkwLDE0MDM1LDg1NTNdKSxmPXYoWzI2MjAwLDI2MjE0LDI2MjE0LDI2MjE0LDI2MjE0LDI2MjE0LDI2MjE0LDI2MjE0LDI2MjE0LDI2MjE0LDI2MjE0LDI2MjE0LDI2MjE0LDI2MjE0LDI2MjE0LDI2MjE0XSkscz12KFs0MTEzNiwxODk1OCw2OTUxLDUwNDE0LDU4NDg4LDQ0MzM1LDYxNTAsMTIwOTksNTUyMDcsMTU4NjcsMTUzLDExMDg1LDU3MDk5LDIwNDE3LDkzNDQsMTExMzldKTtmdW5jdGlvbiBoKHIsbil7cmV0dXJuIHI8PG58cj4+PjMyLW59ZnVuY3Rpb24gYihyLG4pe3ZhciBlPTI1NSZyW24rM107cmV0dXJuKGU9KGU9ZTw8OHwyNTUmcltuKzJdKTw8OHwyNTUmcltuKzFdKTw8OHwyNTUmcltuKzBdfWZ1bmN0aW9uIEIocixuKXt2YXIgZT1yW25dPDwyNHxyW24rMV08PDE2fHJbbisyXTw8OHxyW24rM10sdD1yW24rNF08PDI0fHJbbis1XTw8MTZ8cltuKzZdPDw4fHJbbis3XTtyZXR1cm4gbmV3IG0oZSx0KX1mdW5jdGlvbiBwKHIsbixlKXt2YXIgdDtmb3IodD0wO3Q8NDt0KyspcltuK3RdPTI1NSZlLGU+Pj49OH1mdW5jdGlvbiBTKHIsbixlKXtyW25dPWUuaGk+PjI0JjI1NSxyW24rMV09ZS5oaT4+MTYmMjU1LHJbbisyXT1lLmhpPj44JjI1NSxyW24rM109MjU1JmUuaGkscltuKzRdPWUubG8+PjI0JjI1NSxyW24rNV09ZS5sbz4+MTYmMjU1LHJbbis2XT1lLmxvPj44JjI1NSxyW24rN109MjU1JmUubG99ZnVuY3Rpb24gdShyLG4sZSx0LG8pe3ZhciBpLGE9MDtmb3IoaT0wO2k8bztpKyspYXw9cltuK2ldXmVbdCtpXTtyZXR1cm4oMSZhLTE+Pj44KS0xfWZ1bmN0aW9uIEEocixuLGUsdCl7cmV0dXJuIHUocixuLGUsdCwxNil9ZnVuY3Rpb24gXyhyLG4sZSx0KXtyZXR1cm4gdShyLG4sZSx0LDMyKX1mdW5jdGlvbiBVKHIsbixlLHQsbyl7dmFyIGksYSxmLHU9bmV3IFVpbnQzMkFycmF5KDE2KSxjPW5ldyBVaW50MzJBcnJheSgxNiksdz1uZXcgVWludDMyQXJyYXkoMTYpLHk9bmV3IFVpbnQzMkFycmF5KDQpO2ZvcihpPTA7aTw0O2krKyljWzUqaV09Yih0LDQqaSksY1sxK2ldPWIoZSw0KmkpLGNbNitpXT1iKG4sNCppKSxjWzExK2ldPWIoZSwxNis0KmkpO2ZvcihpPTA7aTwxNjtpKyspd1tpXT1jW2ldO2ZvcihpPTA7aTwyMDtpKyspe2ZvcihhPTA7YTw0O2ErKyl7Zm9yKGY9MDtmPDQ7ZisrKXlbZl09Y1soNSphKzQqZiklMTZdO2Zvcih5WzFdXj1oKHlbMF0reVszXXwwLDcpLHlbMl1ePWgoeVsxXSt5WzBdfDAsOSkseVszXV49aCh5WzJdK3lbMV18MCwxMykseVswXV49aCh5WzNdK3lbMl18MCwxOCksZj0wO2Y8NDtmKyspdVs0KmErKGErZiklNF09eVtmXX1mb3IoZj0wO2Y8MTY7ZisrKWNbZl09dVtmXX1pZihvKXtmb3IoaT0wO2k8MTY7aSsrKWNbaV09Y1tpXSt3W2ldfDA7Zm9yKGk9MDtpPDQ7aSsrKWNbNSppXT1jWzUqaV0tYih0LDQqaSl8MCxjWzYraV09Y1s2K2ldLWIobiw0KmkpfDA7Zm9yKGk9MDtpPDQ7aSsrKXAociw0KmksY1s1KmldKSxwKHIsMTYrNCppLGNbNitpXSl9ZWxzZSBmb3IoaT0wO2k8MTY7aSsrKXAociw0KmksY1tpXSt3W2ldfDApfWZ1bmN0aW9uIEUocixuLGUsdCl7VShyLG4sZSx0LCExKX1mdW5jdGlvbiB4KHIsbixlLHQpe3JldHVybiBVKHIsbixlLHQsITApLDB9dmFyIGQ9bmV3IFVpbnQ4QXJyYXkoWzEwMSwxMjAsMTEyLDk3LDExMCwxMDAsMzIsNTEsNTAsNDUsOTgsMTIxLDExNiwxMDEsMzIsMTA3XSk7ZnVuY3Rpb24gSyhyLG4sZSx0LG8saSxhKXt2YXIgZix1LGM9bmV3IFVpbnQ4QXJyYXkoMTYpLHc9bmV3IFVpbnQ4QXJyYXkoNjQpO2lmKCFvKXJldHVybiAwO2Zvcih1PTA7dTwxNjt1KyspY1t1XT0wO2Zvcih1PTA7dTw4O3UrKyljW3VdPWlbdV07Zm9yKDs2NDw9bzspe2ZvcihFKHcsYyxhLGQpLHU9MDt1PDY0O3UrKylyW24rdV09KGU/ZVt0K3VdOjApXndbdV07Zm9yKGY9MSx1PTg7dTwxNjt1KyspZj1mKygyNTUmY1t1XSl8MCxjW3VdPTI1NSZmLGY+Pj49ODtvLT02NCxuKz02NCxlJiYodCs9NjQpfWlmKDA8bylmb3IoRSh3LGMsYSxkKSx1PTA7dTxvO3UrKylyW24rdV09KGU/ZVt0K3VdOjApXndbdV07cmV0dXJuIDB9ZnVuY3Rpb24gWShyLG4sZSx0LG8pe3JldHVybiBLKHIsbixudWxsLDAsZSx0LG8pfWZ1bmN0aW9uIEwocixuLGUsdCxvKXt2YXIgaT1uZXcgVWludDhBcnJheSgzMik7cmV0dXJuIHgoaSx0LG8sZCksWShyLG4sZSx0LnN1YmFycmF5KDE2KSxpKX1mdW5jdGlvbiBUKHIsbixlLHQsbyxpLGEpe3ZhciBmPW5ldyBVaW50OEFycmF5KDMyKTtyZXR1cm4geChmLGksYSxkKSxLKHIsbixlLHQsbyxpLnN1YmFycmF5KDE2KSxmKX1mdW5jdGlvbiBrKHIsbil7dmFyIGUsdD0wO2ZvcihlPTA7ZTwxNztlKyspdD10KyhyW2VdK25bZV18MCl8MCxyW2VdPTI1NSZ0LHQ+Pj49OH12YXIgej1uZXcgVWludDMyQXJyYXkoWzUsMCwwLDAsMCwwLDAsMCwwLDAsMCwwLDAsMCwwLDAsMjUyXSk7ZnVuY3Rpb24gUihyLG4sZSx0LG8saSl7dmFyIGEsZix1LGMsdz1uZXcgVWludDMyQXJyYXkoMTcpLHk9bmV3IFVpbnQzMkFycmF5KDE3KSxsPW5ldyBVaW50MzJBcnJheSgxNykscz1uZXcgVWludDMyQXJyYXkoMTcpLGg9bmV3IFVpbnQzMkFycmF5KDE3KTtmb3IodT0wO3U8MTc7dSsrKXlbdV09bFt1XT0wO2Zvcih1PTA7dTwxNjt1KyspeVt1XT1pW3VdO2Zvcih5WzNdJj0xNSx5WzRdJj0yNTIseVs3XSY9MTUseVs4XSY9MjUyLHlbMTFdJj0xNSx5WzEyXSY9MjUyLHlbMTVdJj0xNTswPG87KXtmb3IodT0wO3U8MTc7dSsrKXNbdV09MDtmb3IodT0wO3U8MTYmJnU8bzsrK3Upc1t1XT1lW3QrdV07Zm9yKHNbdV09MSx0Kz11LG8tPXUsayhsLHMpLGY9MDtmPDE3O2YrKylmb3IodT13W2ZdPTA7dTwxNzt1Kyspd1tmXT13W2ZdK2xbdV0qKHU8PWY/eVtmLXVdOjMyMCp5W2YrMTctdV18MCl8MDtmb3IoZj0wO2Y8MTc7ZisrKWxbZl09d1tmXTtmb3IodT1jPTA7dTwxNjt1KyspYz1jK2xbdV18MCxsW3VdPTI1NSZjLGM+Pj49ODtmb3IoYz1jK2xbMTZdfDAsbFsxNl09MyZjLGM9NSooYz4+PjIpfDAsdT0wO3U8MTY7dSsrKWM9YytsW3VdfDAsbFt1XT0yNTUmYyxjPj4+PTg7Yz1jK2xbMTZdfDAsbFsxNl09Y31mb3IodT0wO3U8MTc7dSsrKWhbdV09bFt1XTtmb3IoayhsLHopLGE9MHwtKGxbMTZdPj4+NyksdT0wO3U8MTc7dSsrKWxbdV1ePWEmKGhbdV1ebFt1XSk7Zm9yKHU9MDt1PDE2O3UrKylzW3VdPWlbdSsxNl07Zm9yKHNbMTZdPTAsayhsLHMpLHU9MDt1PDE2O3UrKylyW24rdV09bFt1XTtyZXR1cm4gMH1mdW5jdGlvbiBQKHIsbixlLHQsbyxpKXt2YXIgYT1uZXcgVWludDhBcnJheSgxNik7cmV0dXJuIFIoYSwwLGUsdCxvLGkpLEEocixuLGEsMCl9ZnVuY3Rpb24gTShyLG4sZSx0LG8pe3ZhciBpO2lmKGU8MzIpcmV0dXJuLTE7Zm9yKFQociwwLG4sMCxlLHQsbyksUihyLDE2LHIsMzIsZS0zMixyKSxpPTA7aTwxNjtpKyspcltpXT0wO3JldHVybiAwfWZ1bmN0aW9uIE4ocixuLGUsdCxvKXt2YXIgaSxhPW5ldyBVaW50OEFycmF5KDMyKTtpZihlPDMyKXJldHVybi0xO2lmKEwoYSwwLDMyLHQsbyksMCE9PVAobiwxNixuLDMyLGUtMzIsYSkpcmV0dXJuLTE7Zm9yKFQociwwLG4sMCxlLHQsbyksaT0wO2k8MzI7aSsrKXJbaV09MDtyZXR1cm4gMH1mdW5jdGlvbiBPKHIsbil7dmFyIGU7Zm9yKGU9MDtlPDE2O2UrKylyW2VdPTB8bltlXX1mdW5jdGlvbiBDKHIpe3ZhciBuLGU7Zm9yKGU9MDtlPDE2O2UrKylyW2VdKz02NTUzNixuPU1hdGguZmxvb3IocltlXS82NTUzNiksclsoZSsxKSooZTwxNT8xOjApXSs9bi0xKzM3KihuLTEpKigxNT09PWU/MTowKSxyW2VdLT02NTUzNipufWZ1bmN0aW9uIEYocixuLGUpe2Zvcih2YXIgdCxvPX4oZS0xKSxpPTA7aTwxNjtpKyspdD1vJihyW2ldXm5baV0pLHJbaV1ePXQsbltpXV49dH1mdW5jdGlvbiBaKHIsbil7dmFyIGUsdCxvLGk9digpLGE9digpO2ZvcihlPTA7ZTwxNjtlKyspYVtlXT1uW2VdO2ZvcihDKGEpLEMoYSksQyhhKSx0PTA7dDwyO3QrKyl7Zm9yKGlbMF09YVswXS02NTUxNyxlPTE7ZTwxNTtlKyspaVtlXT1hW2VdLTY1NTM1LShpW2UtMV0+PjE2JjEpLGlbZS0xXSY9NjU1MzU7aVsxNV09YVsxNV0tMzI3NjctKGlbMTRdPj4xNiYxKSxvPWlbMTVdPj4xNiYxLGlbMTRdJj02NTUzNSxGKGEsaSwxLW8pfWZvcihlPTA7ZTwxNjtlKyspclsyKmVdPTI1NSZhW2VdLHJbMiplKzFdPWFbZV0+Pjh9ZnVuY3Rpb24gRyhyLG4pe3ZhciBlPW5ldyBVaW50OEFycmF5KDMyKSx0PW5ldyBVaW50OEFycmF5KDMyKTtyZXR1cm4gWihlLHIpLFoodCxuKSxfKGUsMCx0LDApfWZ1bmN0aW9uIHEocil7dmFyIG49bmV3IFVpbnQ4QXJyYXkoMzIpO3JldHVybiBaKG4sciksMSZuWzBdfWZ1bmN0aW9uIEQocixuKXt2YXIgZTtmb3IoZT0wO2U8MTY7ZSsrKXJbZV09blsyKmVdKyhuWzIqZSsxXTw8OCk7clsxNV0mPTMyNzY3fWZ1bmN0aW9uIEkocixuLGUpe3ZhciB0O2Zvcih0PTA7dDwxNjt0Kyspclt0XT1uW3RdK2VbdF18MH1mdW5jdGlvbiBWKHIsbixlKXt2YXIgdDtmb3IodD0wO3Q8MTY7dCsrKXJbdF09blt0XS1lW3RdfDB9ZnVuY3Rpb24gWChyLG4sZSl7dmFyIHQsbyxpPW5ldyBGbG9hdDY0QXJyYXkoMzEpO2Zvcih0PTA7dDwzMTt0KyspaVt0XT0wO2Zvcih0PTA7dDwxNjt0KyspZm9yKG89MDtvPDE2O28rKylpW3Qrb10rPW5bdF0qZVtvXTtmb3IodD0wO3Q8MTU7dCsrKWlbdF0rPTM4KmlbdCsxNl07Zm9yKHQ9MDt0PDE2O3QrKylyW3RdPWlbdF07QyhyKSxDKHIpfWZ1bmN0aW9uIGoocixuKXtYKHIsbixuKX1mdW5jdGlvbiBIKHIsbil7dmFyIGUsdD12KCk7Zm9yKGU9MDtlPDE2O2UrKyl0W2VdPW5bZV07Zm9yKGU9MjUzOzA8PWU7ZS0tKWoodCx0KSwyIT09ZSYmNCE9PWUmJlgodCx0LG4pO2ZvcihlPTA7ZTwxNjtlKyspcltlXT10W2VdfWZ1bmN0aW9uIEoocixuKXt2YXIgZSx0PXYoKTtmb3IoZT0wO2U8MTY7ZSsrKXRbZV09bltlXTtmb3IoZT0yNTA7MDw9ZTtlLS0paih0LHQpLDEhPT1lJiZYKHQsdCxuKTtmb3IoZT0wO2U8MTY7ZSsrKXJbZV09dFtlXX1mdW5jdGlvbiBRKHIsbixlKXt2YXIgdCxvLGk9bmV3IFVpbnQ4QXJyYXkoMzIpLGE9bmV3IEZsb2F0NjRBcnJheSg4MCksZj12KCksdT12KCksYz12KCksdz12KCkseT12KCksbD12KCk7Zm9yKG89MDtvPDMxO28rKylpW29dPW5bb107Zm9yKGlbMzFdPTEyNyZuWzMxXXw2NCxpWzBdJj0yNDgsRChhLGUpLG89MDtvPDE2O28rKyl1W29dPWFbb10sd1tvXT1mW29dPWNbb109MDtmb3IoZlswXT13WzBdPTEsbz0yNTQ7MDw9bzstLW8pRihmLHUsdD1pW28+Pj4zXT4+Pig3Jm8pJjEpLEYoYyx3LHQpLEkoeSxmLGMpLFYoZixmLGMpLEkoYyx1LHcpLFYodSx1LHcpLGoodyx5KSxqKGwsZiksWChmLGMsZiksWChjLHUseSksSSh5LGYsYyksVihmLGYsYyksaih1LGYpLFYoYyx3LGwpLFgoZixjLGcpLEkoZixmLHcpLFgoYyxjLGYpLFgoZix3LGwpLFgodyx1LGEpLGoodSx5KSxGKGYsdSx0KSxGKGMsdyx0KTtmb3Iobz0wO288MTY7bysrKWFbbysxNl09ZltvXSxhW28rMzJdPWNbb10sYVtvKzQ4XT11W29dLGFbbys2NF09d1tvXTt2YXIgcz1hLnN1YmFycmF5KDMyKSxoPWEuc3ViYXJyYXkoMTYpO3JldHVybiBIKHMscyksWChoLGgscyksWihyLGgpLDB9ZnVuY3Rpb24gVyhyLG4pe3JldHVybiBRKHIsbixlKX1mdW5jdGlvbiAkKHIsbil7cmV0dXJuIGEobiwzMiksVyhyLG4pfWZ1bmN0aW9uIHJyKHIsbixlKXt2YXIgdD1uZXcgVWludDhBcnJheSgzMik7cmV0dXJuIFEodCxlLG4pLHgocixvLHQsZCl9dmFyIG5yPU0sZXI9TjtmdW5jdGlvbiB0cigpe3ZhciByLG4sZSx0PTAsbz0wLGk9MCxhPTAsZj02NTUzNTtmb3IoZT0wO2U8YXJndW1lbnRzLmxlbmd0aDtlKyspdCs9KHI9YXJndW1lbnRzW2VdLmxvKSZmLG8rPXI+Pj4xNixpKz0obj1hcmd1bWVudHNbZV0uaGkpJmYsYSs9bj4+PjE2O3JldHVybiBuZXcgbSgoaSs9KG8rPXQ+Pj4xNik+Pj4xNikmZnwoYSs9aT4+PjE2KTw8MTYsdCZmfG88PDE2KX1mdW5jdGlvbiBvcihyLG4pe3JldHVybiBuZXcgbShyLmhpPj4+bixyLmxvPj4+bnxyLmhpPDwzMi1uKX1mdW5jdGlvbiBpcigpe3ZhciByLG49MCxlPTA7Zm9yKHI9MDtyPGFyZ3VtZW50cy5sZW5ndGg7cisrKW5ePWFyZ3VtZW50c1tyXS5sbyxlXj1hcmd1bWVudHNbcl0uaGk7cmV0dXJuIG5ldyBtKGUsbil9ZnVuY3Rpb24gYXIocixuKXt2YXIgZSx0LG89MzItbjtyZXR1cm4gbjwzMj8oZT1yLmhpPj4+bnxyLmxvPDxvLHQ9ci5sbz4+Pm58ci5oaTw8byk6bjw2NCYmKGU9ci5sbz4+Pm58ci5oaTw8byx0PXIuaGk+Pj5ufHIubG88PG8pLG5ldyBtKGUsdCl9dmFyIGZyPVtuZXcgbSgxMTE2MzUyNDA4LDM2MDk3Njc0NTgpLG5ldyBtKDE4OTk0NDc0NDEsNjAyODkxNzI1KSxuZXcgbSgzMDQ5MzIzNDcxLDM5NjQ0ODQzOTkpLG5ldyBtKDM5MjEwMDk1NzMsMjE3MzI5NTU0OCksbmV3IG0oOTYxOTg3MTYzLDQwODE2Mjg0NzIpLG5ldyBtKDE1MDg5NzA5OTMsMzA1MzgzNDI2NSksbmV3IG0oMjQ1MzYzNTc0OCwyOTM3NjcxNTc5KSxuZXcgbSgyODcwNzYzMjIxLDM2NjQ2MDk1NjApLG5ldyBtKDM2MjQzODEwODAsMjczNDg4MzM5NCksbmV3IG0oMzEwNTk4NDAxLDExNjQ5OTY1NDIpLG5ldyBtKDYwNzIyNTI3OCwxMzIzNjEwNzY0KSxuZXcgbSgxNDI2ODgxOTg3LDM1OTAzMDQ5OTQpLG5ldyBtKDE5MjUwNzgzODgsNDA2ODE4MjM4MyksbmV3IG0oMjE2MjA3ODIwNiw5OTEzMzYxMTMpLG5ldyBtKDI2MTQ4ODgxMDMsNjMzODAzMzE3KSxuZXcgbSgzMjQ4MjIyNTgwLDM0Nzk3NzQ4NjgpLG5ldyBtKDM4MzUzOTA0MDEsMjY2NjYxMzQ1OCksbmV3IG0oNDAyMjIyNDc3NCw5NDQ3MTExMzkpLG5ldyBtKDI2NDM0NzA3OCwyMzQxMjYyNzczKSxuZXcgbSg2MDQ4MDc2MjgsMjAwNzgwMDkzMyksbmV3IG0oNzcwMjU1OTgzLDE0OTU5OTA5MDEpLG5ldyBtKDEyNDkxNTAxMjIsMTg1NjQzMTIzNSksbmV3IG0oMTU1NTA4MTY5MiwzMTc1MjE4MTMyKSxuZXcgbSgxOTk2MDY0OTg2LDIxOTg5NTA4MzcpLG5ldyBtKDI1NTQyMjA4ODIsMzk5OTcxOTMzOSksbmV3IG0oMjgyMTgzNDM0OSw3NjY3ODQwMTYpLG5ldyBtKDI5NTI5OTY4MDgsMjU2NjU5NDg3OSksbmV3IG0oMzIxMDMxMzY3MSwzMjAzMzM3OTU2KSxuZXcgbSgzMzM2NTcxODkxLDEwMzQ0NTcwMjYpLG5ldyBtKDM1ODQ1Mjg3MTEsMjQ2Njk0ODkwMSksbmV3IG0oMTEzOTI2OTkzLDM3NTgzMjYzODMpLG5ldyBtKDMzODI0MTg5NSwxNjg3MTc5MzYpLG5ldyBtKDY2NjMwNzIwNSwxMTg4MTc5OTY0KSxuZXcgbSg3NzM1Mjk5MTIsMTU0NjA0NTczNCksbmV3IG0oMTI5NDc1NzM3MiwxNTIyODA1NDg1KSxuZXcgbSgxMzk2MTgyMjkxLDI2NDM4MzM4MjMpLG5ldyBtKDE2OTUxODM3MDAsMjM0MzUyNzM5MCksbmV3IG0oMTk4NjY2MTA1MSwxMDE0NDc3NDgwKSxuZXcgbSgyMTc3MDI2MzUwLDEyMDY3NTkxNDIpLG5ldyBtKDI0NTY5NTYwMzcsMzQ0MDc3NjI3KSxuZXcgbSgyNzMwNDg1OTIxLDEyOTA4NjM0NjApLG5ldyBtKDI4MjAzMDI0MTEsMzE1ODQ1NDI3MyksbmV3IG0oMzI1OTczMDgwMCwzNTA1OTUyNjU3KSxuZXcgbSgzMzQ1NzY0NzcxLDEwNjIxNzAwOCksbmV3IG0oMzUxNjA2NTgxNywzNjA2MDA4MzQ0KSxuZXcgbSgzNjAwMzUyODA0LDE0MzI3MjU3NzYpLG5ldyBtKDQwOTQ1NzE5MDksMTQ2NzAzMTU5NCksbmV3IG0oMjc1NDIzMzQ0LDg1MTE2OTcyMCksbmV3IG0oNDMwMjI3NzM0LDMxMDA4MjM3NTIpLG5ldyBtKDUwNjk0ODYxNiwxMzYzMjU4MTk1KSxuZXcgbSg2NTkwNjA1NTYsMzc1MDY4NTU5MyksbmV3IG0oODgzOTk3ODc3LDM3ODUwNTAyODApLG5ldyBtKDk1ODEzOTU3MSwzMzE4MzA3NDI3KSxuZXcgbSgxMzIyODIyMjE4LDM4MTI3MjM0MDMpLG5ldyBtKDE1MzcwMDIwNjMsMjAwMzAzNDk5NSksbmV3IG0oMTc0Nzg3Mzc3OSwzNjAyMDM2ODk5KSxuZXcgbSgxOTU1NTYyMjIyLDE1NzU5OTAwMTIpLG5ldyBtKDIwMjQxMDQ4MTUsMTEyNTU5MjkyOCksbmV3IG0oMjIyNzczMDQ1MiwyNzE2OTA0MzA2KSxuZXcgbSgyMzYxODUyNDI0LDQ0Mjc3NjA0NCksbmV3IG0oMjQyODQzNjQ3NCw1OTM2OTgzNDQpLG5ldyBtKDI3NTY3MzQxODcsMzczMzExMDI0OSksbmV3IG0oMzIwNDAzMTQ3OSwyOTk5MzUxNTczKSxuZXcgbSgzMzI5MzI1Mjk4LDM4MTU5MjA0MjcpLG5ldyBtKDMzOTE1Njk2MTQsMzkyODM4MzkwMCksbmV3IG0oMzUxNTI2NzI3MSw1NjYyODA3MTEpLG5ldyBtKDM5NDAxODc2MDYsMzQ1NDA2OTUzNCksbmV3IG0oNDExODYzMDI3MSw0MDAwMjM5OTkyKSxuZXcgbSgxMTY0MTg0NzQsMTkxNDEzODU1NCksbmV3IG0oMTc0MjkyNDIxLDI3MzEwNTUyNzApLG5ldyBtKDI4OTM4MDM1NiwzMjAzOTkzMDA2KSxuZXcgbSg0NjAzOTMyNjksMzIwNjIwMzE1KSxuZXcgbSg2ODU0NzE3MzMsNTg3NDk2ODM2KSxuZXcgbSg4NTIxNDI5NzEsMTA4Njc5Mjg1MSksbmV3IG0oMTAxNzAzNjI5OCwzNjU1NDMxMDApLG5ldyBtKDExMjYwMDA1ODAsMjYxODI5NzY3NiksbmV3IG0oMTI4ODAzMzQ3MCwzNDA5ODU1MTU4KSxuZXcgbSgxNTAxNTA1OTQ4LDQyMzQ1MDk4NjYpLG5ldyBtKDE2MDcxNjc5MTUsOTg3MTY3NDY4KSxuZXcgbSgxODE2NDAyMzE2LDEyNDYxODk1OTEpXTtmdW5jdGlvbiB1cihyLG4sZSl7dmFyIHQsbyxpLGE9W10sZj1bXSx1PVtdLGM9W107Zm9yKG89MDtvPDg7bysrKWFbb109dVtvXT1CKHIsOCpvKTtmb3IodmFyIHcseSxsLHMsaCx2LGcsYixwLEEsXyxVLEUseCxkPTA7MTI4PD1lOyl7Zm9yKG89MDtvPDE2O28rKyljW29dPUIobiw4Km8rZCk7Zm9yKG89MDtvPDgwO28rKyl7Zm9yKGk9MDtpPDg7aSsrKWZbaV09dVtpXTtmb3IodD10cih1WzddLGlyKGFyKHg9dVs0XSwxNCksYXIoeCwxOCksYXIoeCw0MSkpLChwPXVbNF0sQT11WzVdLF89dVs2XSwwLFU9cC5oaSZBLmhpXn5wLmhpJl8uaGksRT1wLmxvJkEubG9efnAubG8mXy5sbyxuZXcgbShVLEUpKSxmcltvXSxjW28lMTZdKSxmWzddPXRyKHQsaXIoYXIoYj11WzBdLDI4KSxhcihiLDM0KSxhcihiLDM5KSksKGw9dVswXSxzPXVbMV0saD11WzJdLDAsdj1sLmhpJnMuaGlebC5oaSZoLmhpXnMuaGkmaC5oaSxnPWwubG8mcy5sb15sLmxvJmgubG9ecy5sbyZoLmxvLG5ldyBtKHYsZykpKSxmWzNdPXRyKGZbM10sdCksaT0wO2k8ODtpKyspdVsoaSsxKSU4XT1mW2ldO2lmKG8lMTY9PTE1KWZvcihpPTA7aTwxNjtpKyspY1tpXT10cihjW2ldLGNbKGkrOSklMTZdLGlyKGFyKHk9Y1soaSsxKSUxNl0sMSksYXIoeSw4KSxvcih5LDcpKSxpcihhcih3PWNbKGkrMTQpJTE2XSwxOSksYXIodyw2MSksb3Iodyw2KSkpfWZvcihvPTA7bzw4O28rKyl1W29dPXRyKHVbb10sYVtvXSksYVtvXT11W29dO2QrPTEyOCxlLT0xMjh9Zm9yKG89MDtvPDg7bysrKVMociw4Km8sYVtvXSk7cmV0dXJuIGV9dmFyIGNyPW5ldyBVaW50OEFycmF5KFsxMDYsOSwyMzAsMTAzLDI0MywxODgsMjAxLDgsMTg3LDEwMywxNzQsMTMzLDEzMiwyMDIsMTY3LDU5LDYwLDExMCwyNDMsMTE0LDI1NCwxNDgsMjQ4LDQzLDE2NSw3OSwyNDUsNTgsOTUsMjksNTQsMjQxLDgxLDE0LDgyLDEyNywxNzMsMjMwLDEzMCwyMDksMTU1LDUsMTA0LDE0MCw0Myw2MiwxMDgsMzEsMzEsMTMxLDIxNywxNzEsMjUxLDY1LDE4OSwxMDcsOTEsMjI0LDIwNSwyNSwxOSwxMjYsMzMsMTIxXSk7ZnVuY3Rpb24gd3IocixuLGUpe3ZhciB0LG89bmV3IFVpbnQ4QXJyYXkoNjQpLGk9bmV3IFVpbnQ4QXJyYXkoMjU2KSxhPWU7Zm9yKHQ9MDt0PDY0O3QrKylvW3RdPWNyW3RdO2Zvcih1cihvLG4sZSksZSU9MTI4LHQ9MDt0PDI1Njt0KyspaVt0XT0wO2Zvcih0PTA7dDxlO3QrKylpW3RdPW5bYS1lK3RdO2ZvcihpW2VdPTEyOCxpWyhlPTI1Ni0xMjgqKGU8MTEyPzE6MCkpLTldPTAsUyhpLGUtOCxuZXcgbShhLzUzNjg3MDkxMnwwLGE8PDMpKSx1cihvLGksZSksdD0wO3Q8NjQ7dCsrKXJbdF09b1t0XTtyZXR1cm4gMH1mdW5jdGlvbiB5cihyLG4pe3ZhciBlPXYoKSx0PXYoKSxvPXYoKSxpPXYoKSxhPXYoKSxmPXYoKSx1PXYoKSxjPXYoKSx3PXYoKTtWKGUsclsxXSxyWzBdKSxWKHcsblsxXSxuWzBdKSxYKGUsZSx3KSxJKHQsclswXSxyWzFdKSxJKHcsblswXSxuWzFdKSxYKHQsdCx3KSxYKG8sclszXSxuWzNdKSxYKG8sbyxsKSxYKGksclsyXSxuWzJdKSxJKGksaSxpKSxWKGEsdCxlKSxWKGYsaSxvKSxJKHUsaSxvKSxJKGMsdCxlKSxYKHJbMF0sYSxmKSxYKHJbMV0sYyx1KSxYKHJbMl0sdSxmKSxYKHJbM10sYSxjKX1mdW5jdGlvbiBscihyLG4sZSl7dmFyIHQ7Zm9yKHQ9MDt0PDQ7dCsrKUYoclt0XSxuW3RdLGUpfWZ1bmN0aW9uIHNyKHIsbil7dmFyIGU9digpLHQ9digpLG89digpO0gobyxuWzJdKSxYKGUsblswXSxvKSxYKHQsblsxXSxvKSxaKHIsdCksclszMV1ePXEoZSk8PDd9ZnVuY3Rpb24gaHIocixuLGUpe3ZhciB0LG87Zm9yKE8oclswXSxjKSxPKHJbMV0sdyksTyhyWzJdLHcpLE8oclszXSxjKSxvPTI1NTswPD1vOy0tbylscihyLG4sdD1lW28vOHwwXT4+KDcmbykmMSkseXIobixyKSx5cihyLHIpLGxyKHIsbix0KX1mdW5jdGlvbiB2cihyLG4pe3ZhciBlPVt2KCksdigpLHYoKSx2KCldO08oZVswXSx0KSxPKGVbMV0sZiksTyhlWzJdLHcpLFgoZVszXSx0LGYpLGhyKHIsZSxuKX1mdW5jdGlvbiBncihyLG4sZSl7dmFyIHQsbz1uZXcgVWludDhBcnJheSg2NCksaT1bdigpLHYoKSx2KCksdigpXTtmb3IoZXx8YShuLDMyKSx3cihvLG4sMzIpLG9bMF0mPTI0OCxvWzMxXSY9MTI3LG9bMzFdfD02NCx2cihpLG8pLHNyKHIsaSksdD0wO3Q8MzI7dCsrKW5bdCszMl09clt0XTtyZXR1cm4gMH12YXIgYnI9bmV3IEZsb2F0NjRBcnJheShbMjM3LDIxMSwyNDUsOTIsMjYsOTksMTgsODgsMjE0LDE1NiwyNDcsMTYyLDIyMiwyNDksMjIyLDIwLDAsMCwwLDAsMCwwLDAsMCwwLDAsMCwwLDAsMCwwLDE2XSk7ZnVuY3Rpb24gcHIocixuKXt2YXIgZSx0LG8saTtmb3IodD02MzszMjw9dDstLXQpe2ZvcihlPTAsbz10LTMyLGk9dC0xMjtvPGk7KytvKW5bb10rPWUtMTYqblt0XSpicltvLSh0LTMyKV0sZT1NYXRoLmZsb29yKChuW29dKzEyOCkvMjU2KSxuW29dLT0yNTYqZTtuW29dKz1lLG5bdF09MH1mb3Iobz1lPTA7bzwzMjtvKyspbltvXSs9ZS0oblszMV0+PjQpKmJyW29dLGU9bltvXT4+OCxuW29dJj0yNTU7Zm9yKG89MDtvPDMyO28rKyluW29dLT1lKmJyW29dO2Zvcih0PTA7dDwzMjt0Kyspblt0KzFdKz1uW3RdPj44LHJbdF09MjU1Jm5bdF19ZnVuY3Rpb24gQXIocil7dmFyIG4sZT1uZXcgRmxvYXQ2NEFycmF5KDY0KTtmb3Iobj0wO248NjQ7bisrKWVbbl09cltuXTtmb3Iobj0wO248NjQ7bisrKXJbbl09MDtwcihyLGUpfWZ1bmN0aW9uIF9yKHIsbixlLHQpe3ZhciBvLGksYT1uZXcgVWludDhBcnJheSg2NCksZj1uZXcgVWludDhBcnJheSg2NCksdT1uZXcgVWludDhBcnJheSg2NCksYz1uZXcgRmxvYXQ2NEFycmF5KDY0KSx3PVt2KCksdigpLHYoKSx2KCldO3dyKGEsdCwzMiksYVswXSY9MjQ4LGFbMzFdJj0xMjcsYVszMV18PTY0O3ZhciB5PWUrNjQ7Zm9yKG89MDtvPGU7bysrKXJbNjQrb109bltvXTtmb3Iobz0wO288MzI7bysrKXJbMzIrb109YVszMitvXTtmb3Iod3IodSxyLnN1YmFycmF5KDMyKSxlKzMyKSxBcih1KSx2cih3LHUpLHNyKHIsdyksbz0zMjtvPDY0O28rKylyW29dPXRbb107Zm9yKHdyKGYscixlKzY0KSxBcihmKSxvPTA7bzw2NDtvKyspY1tvXT0wO2ZvcihvPTA7bzwzMjtvKyspY1tvXT11W29dO2ZvcihvPTA7bzwzMjtvKyspZm9yKGk9MDtpPDMyO2krKyljW28raV0rPWZbb10qYVtpXTtyZXR1cm4gcHIoci5zdWJhcnJheSgzMiksYykseX1mdW5jdGlvbiBVcihyLG4sZSx0KXt2YXIgbyxpPW5ldyBVaW50OEFycmF5KDMyKSxhPW5ldyBVaW50OEFycmF5KDY0KSxmPVt2KCksdigpLHYoKSx2KCldLHU9W3YoKSx2KCksdigpLHYoKV07aWYoZTw2NClyZXR1cm4tMTtpZihmdW5jdGlvbihyLG4pe3ZhciBlPXYoKSx0PXYoKSxvPXYoKSxpPXYoKSxhPXYoKSxmPXYoKSx1PXYoKTtpZihPKHJbMl0sdyksRChyWzFdLG4pLGoobyxyWzFdKSxYKGksbyx5KSxWKG8sbyxyWzJdKSxJKGksclsyXSxpKSxqKGEsaSksaihmLGEpLFgodSxmLGEpLFgoZSx1LG8pLFgoZSxlLGkpLEooZSxlKSxYKGUsZSxvKSxYKGUsZSxpKSxYKGUsZSxpKSxYKHJbMF0sZSxpKSxqKHQsclswXSksWCh0LHQsaSksRyh0LG8pJiZYKHJbMF0sclswXSxzKSxqKHQsclswXSksWCh0LHQsaSksRyh0LG8pKXJldHVybiAxO3EoclswXSk9PT1uWzMxXT4+NyYmVihyWzBdLGMsclswXSksWChyWzNdLHJbMF0sclsxXSl9KHUsdCkpcmV0dXJuLTE7Zm9yKG89MDtvPGU7bysrKXJbb109bltvXTtmb3Iobz0wO288MzI7bysrKXJbbyszMl09dFtvXTtpZih3cihhLHIsZSksQXIoYSksaHIoZix1LGEpLHZyKHUsbi5zdWJhcnJheSgzMikpLHlyKGYsdSksc3IoaSxmKSxlLT02NCxfKG4sMCxpLDApKXtmb3Iobz0wO288ZTtvKyspcltvXT0wO3JldHVybi0xfWZvcihvPTA7bzxlO28rKylyW29dPW5bbys2NF07cmV0dXJuIGV9ZnVuY3Rpb24gRXIocixuKXtpZigzMiE9PXIubGVuZ3RoKXRocm93IG5ldyBFcnJvcigiYmFkIGtleSBzaXplIik7aWYoMjQhPT1uLmxlbmd0aCl0aHJvdyBuZXcgRXJyb3IoImJhZCBub25jZSBzaXplIil9ZnVuY3Rpb24geHIoKXtmb3IodmFyIHI9MDtyPGFyZ3VtZW50cy5sZW5ndGg7cisrKWlmKCEoYXJndW1lbnRzW3JdaW5zdGFuY2VvZiBVaW50OEFycmF5KSl0aHJvdyBuZXcgVHlwZUVycm9yKCJ1bmV4cGVjdGVkIHR5cGUsIHVzZSBVaW50OEFycmF5Iil9ZnVuY3Rpb24gZHIocil7Zm9yKHZhciBuPTA7bjxyLmxlbmd0aDtuKyspcltuXT0wfWkubG93bGV2ZWw9e2NyeXB0b19jb3JlX2hzYWxzYTIwOngsY3J5cHRvX3N0cmVhbV94b3I6VCxjcnlwdG9fc3RyZWFtOkwsY3J5cHRvX3N0cmVhbV9zYWxzYTIwX3hvcjpLLGNyeXB0b19zdHJlYW1fc2Fsc2EyMDpZLGNyeXB0b19vbmV0aW1lYXV0aDpSLGNyeXB0b19vbmV0aW1lYXV0aF92ZXJpZnk6UCxjcnlwdG9fdmVyaWZ5XzE2OkEsY3J5cHRvX3ZlcmlmeV8zMjpfLGNyeXB0b19zZWNyZXRib3g6TSxjcnlwdG9fc2VjcmV0Ym94X29wZW46TixjcnlwdG9fc2NhbGFybXVsdDpRLGNyeXB0b19zY2FsYXJtdWx0X2Jhc2U6VyxjcnlwdG9fYm94X2JlZm9yZW5tOnJyLGNyeXB0b19ib3hfYWZ0ZXJubTpucixjcnlwdG9fYm94OmZ1bmN0aW9uKHIsbixlLHQsbyxpKXt2YXIgYT1uZXcgVWludDhBcnJheSgzMik7cmV0dXJuIHJyKGEsbyxpKSxucihyLG4sZSx0LGEpfSxjcnlwdG9fYm94X29wZW46ZnVuY3Rpb24ocixuLGUsdCxvLGkpe3ZhciBhPW5ldyBVaW50OEFycmF5KDMyKTtyZXR1cm4gcnIoYSxvLGkpLGVyKHIsbixlLHQsYSl9LGNyeXB0b19ib3hfa2V5cGFpcjokLGNyeXB0b19oYXNoOndyLGNyeXB0b19zaWduOl9yLGNyeXB0b19zaWduX2tleXBhaXI6Z3IsY3J5cHRvX3NpZ25fb3BlbjpVcixjcnlwdG9fc2VjcmV0Ym94X0tFWUJZVEVTOjMyLGNyeXB0b19zZWNyZXRib3hfTk9OQ0VCWVRFUzoyNCxjcnlwdG9fc2VjcmV0Ym94X1pFUk9CWVRFUzozMixjcnlwdG9fc2VjcmV0Ym94X0JPWFpFUk9CWVRFUzoxNixjcnlwdG9fc2NhbGFybXVsdF9CWVRFUzozMixjcnlwdG9fc2NhbGFybXVsdF9TQ0FMQVJCWVRFUzozMixjcnlwdG9fYm94X1BVQkxJQ0tFWUJZVEVTOjMyLGNyeXB0b19ib3hfU0VDUkVUS0VZQllURVM6MzIsY3J5cHRvX2JveF9CRUZPUkVOTUJZVEVTOjMyLGNyeXB0b19ib3hfTk9OQ0VCWVRFUzoyNCxjcnlwdG9fYm94X1pFUk9CWVRFUzozMixjcnlwdG9fYm94X0JPWFpFUk9CWVRFUzoxNixjcnlwdG9fc2lnbl9CWVRFUzo2NCxjcnlwdG9fc2lnbl9QVUJMSUNLRVlCWVRFUzozMixjcnlwdG9fc2lnbl9TRUNSRVRLRVlCWVRFUzo2NCxjcnlwdG9fc2lnbl9TRUVEQllURVM6MzIsY3J5cHRvX2hhc2hfQllURVM6NjQsZ2Y6dixEOnksTDpicixwYWNrMjU1MTk6Wix1bnBhY2syNTUxOTpELE06WCxBOkksUzpqLFo6Vixwb3cyNTIzOkosYWRkOnlyLHNldDI1NTE5Ok8sbW9kTDpwcixzY2FsYXJtdWx0OmhyLHNjYWxhcmJhc2U6dnJ9LGkucmFuZG9tQnl0ZXM9ZnVuY3Rpb24ocil7dmFyIG49bmV3IFVpbnQ4QXJyYXkocik7cmV0dXJuIGEobixyKSxufSxpLnNlY3JldGJveD1mdW5jdGlvbihyLG4sZSl7eHIocixuLGUpLEVyKGUsbik7Zm9yKHZhciB0PW5ldyBVaW50OEFycmF5KDMyK3IubGVuZ3RoKSxvPW5ldyBVaW50OEFycmF5KHQubGVuZ3RoKSxpPTA7aTxyLmxlbmd0aDtpKyspdFtpKzMyXT1yW2ldO3JldHVybiBNKG8sdCx0Lmxlbmd0aCxuLGUpLG8uc3ViYXJyYXkoMTYpfSxpLnNlY3JldGJveC5vcGVuPWZ1bmN0aW9uKHIsbixlKXt4cihyLG4sZSksRXIoZSxuKTtmb3IodmFyIHQ9bmV3IFVpbnQ4QXJyYXkoMTYrci5sZW5ndGgpLG89bmV3IFVpbnQ4QXJyYXkodC5sZW5ndGgpLGk9MDtpPHIubGVuZ3RoO2krKyl0W2krMTZdPXJbaV07cmV0dXJuIHQubGVuZ3RoPDMyfHwwIT09TihvLHQsdC5sZW5ndGgsbixlKT9udWxsOm8uc3ViYXJyYXkoMzIpfSxpLnNlY3JldGJveC5rZXlMZW5ndGg9MzIsaS5zZWNyZXRib3gubm9uY2VMZW5ndGg9MjQsaS5zZWNyZXRib3gub3ZlcmhlYWRMZW5ndGg9MTYsaS5zY2FsYXJNdWx0PWZ1bmN0aW9uKHIsbil7aWYoeHIocixuKSwzMiE9PXIubGVuZ3RoKXRocm93IG5ldyBFcnJvcigiYmFkIG4gc2l6ZSIpO2lmKDMyIT09bi5sZW5ndGgpdGhyb3cgbmV3IEVycm9yKCJiYWQgcCBzaXplIik7dmFyIGU9bmV3IFVpbnQ4QXJyYXkoMzIpO3JldHVybiBRKGUscixuKSxlfSxpLnNjYWxhck11bHQuYmFzZT1mdW5jdGlvbihyKXtpZih4cihyKSwzMiE9PXIubGVuZ3RoKXRocm93IG5ldyBFcnJvcigiYmFkIG4gc2l6ZSIpO3ZhciBuPW5ldyBVaW50OEFycmF5KDMyKTtyZXR1cm4gVyhuLHIpLG59LGkuc2NhbGFyTXVsdC5zY2FsYXJMZW5ndGg9MzIsaS5zY2FsYXJNdWx0Lmdyb3VwRWxlbWVudExlbmd0aD0zMixpLmJveD1mdW5jdGlvbihyLG4sZSx0KXt2YXIgbz1pLmJveC5iZWZvcmUoZSx0KTtyZXR1cm4gaS5zZWNyZXRib3gocixuLG8pfSxpLmJveC5iZWZvcmU9ZnVuY3Rpb24ocixuKXt4cihyLG4pLGZ1bmN0aW9uKHIsbil7aWYoMzIhPT1yLmxlbmd0aCl0aHJvdyBuZXcgRXJyb3IoImJhZCBwdWJsaWMga2V5IHNpemUiKTtpZigzMiE9PW4ubGVuZ3RoKXRocm93IG5ldyBFcnJvcigiYmFkIHNlY3JldCBrZXkgc2l6ZSIpfShyLG4pO3ZhciBlPW5ldyBVaW50OEFycmF5KDMyKTtyZXR1cm4gcnIoZSxyLG4pLGV9LGkuYm94LmFmdGVyPWkuc2VjcmV0Ym94LGkuYm94Lm9wZW49ZnVuY3Rpb24ocixuLGUsdCl7dmFyIG89aS5ib3guYmVmb3JlKGUsdCk7cmV0dXJuIGkuc2VjcmV0Ym94Lm9wZW4ocixuLG8pfSxpLmJveC5vcGVuLmFmdGVyPWkuc2VjcmV0Ym94Lm9wZW4saS5ib3gua2V5UGFpcj1mdW5jdGlvbigpe3ZhciByPW5ldyBVaW50OEFycmF5KDMyKSxuPW5ldyBVaW50OEFycmF5KDMyKTtyZXR1cm4gJChyLG4pLHtwdWJsaWNLZXk6cixzZWNyZXRLZXk6bn19LGkuYm94LmtleVBhaXIuZnJvbVNlY3JldEtleT1mdW5jdGlvbihyKXtpZih4cihyKSwzMiE9PXIubGVuZ3RoKXRocm93IG5ldyBFcnJvcigiYmFkIHNlY3JldCBrZXkgc2l6ZSIpO3ZhciBuPW5ldyBVaW50OEFycmF5KDMyKTtyZXR1cm4gVyhuLHIpLHtwdWJsaWNLZXk6bixzZWNyZXRLZXk6bmV3IFVpbnQ4QXJyYXkocil9fSxpLmJveC5wdWJsaWNLZXlMZW5ndGg9MzIsaS5ib3guc2VjcmV0S2V5TGVuZ3RoPTMyLGkuYm94LnNoYXJlZEtleUxlbmd0aD0zMixpLmJveC5ub25jZUxlbmd0aD0yNCxpLmJveC5vdmVyaGVhZExlbmd0aD1pLnNlY3JldGJveC5vdmVyaGVhZExlbmd0aCxpLnNpZ249ZnVuY3Rpb24ocixuKXtpZih4cihyLG4pLDY0IT09bi5sZW5ndGgpdGhyb3cgbmV3IEVycm9yKCJiYWQgc2VjcmV0IGtleSBzaXplIik7dmFyIGU9bmV3IFVpbnQ4QXJyYXkoNjQrci5sZW5ndGgpO3JldHVybiBfcihlLHIsci5sZW5ndGgsbiksZX0saS5zaWduLm9wZW49ZnVuY3Rpb24ocixuKXtpZih4cihyLG4pLDMyIT09bi5sZW5ndGgpdGhyb3cgbmV3IEVycm9yKCJiYWQgcHVibGljIGtleSBzaXplIik7dmFyIGU9bmV3IFVpbnQ4QXJyYXkoci5sZW5ndGgpLHQ9VXIoZSxyLHIubGVuZ3RoLG4pO2lmKHQ8MClyZXR1cm4gbnVsbDtmb3IodmFyIG89bmV3IFVpbnQ4QXJyYXkodCksaT0wO2k8by5sZW5ndGg7aSsrKW9baV09ZVtpXTtyZXR1cm4gb30saS5zaWduLmRldGFjaGVkPWZ1bmN0aW9uKHIsbil7Zm9yKHZhciBlPWkuc2lnbihyLG4pLHQ9bmV3IFVpbnQ4QXJyYXkoNjQpLG89MDtvPHQubGVuZ3RoO28rKyl0W29dPWVbb107cmV0dXJuIHR9LGkuc2lnbi5kZXRhY2hlZC52ZXJpZnk9ZnVuY3Rpb24ocixuLGUpe2lmKHhyKHIsbixlKSw2NCE9PW4ubGVuZ3RoKXRocm93IG5ldyBFcnJvcigiYmFkIHNpZ25hdHVyZSBzaXplIik7aWYoMzIhPT1lLmxlbmd0aCl0aHJvdyBuZXcgRXJyb3IoImJhZCBwdWJsaWMga2V5IHNpemUiKTt2YXIgdCxvPW5ldyBVaW50OEFycmF5KDY0K3IubGVuZ3RoKSxpPW5ldyBVaW50OEFycmF5KDY0K3IubGVuZ3RoKTtmb3IodD0wO3Q8NjQ7dCsrKW9bdF09blt0XTtmb3IodD0wO3Q8ci5sZW5ndGg7dCsrKW9bdCs2NF09clt0XTtyZXR1cm4gMDw9VXIoaSxvLG8ubGVuZ3RoLGUpfSxpLnNpZ24ua2V5UGFpcj1mdW5jdGlvbigpe3ZhciByPW5ldyBVaW50OEFycmF5KDMyKSxuPW5ldyBVaW50OEFycmF5KDY0KTtyZXR1cm4gZ3IocixuKSx7cHVibGljS2V5OnIsc2VjcmV0S2V5Om59fSxpLnNpZ24ua2V5UGFpci5mcm9tU2VjcmV0S2V5PWZ1bmN0aW9uKHIpe2lmKHhyKHIpLDY0IT09ci5sZW5ndGgpdGhyb3cgbmV3IEVycm9yKCJiYWQgc2VjcmV0IGtleSBzaXplIik7Zm9yKHZhciBuPW5ldyBVaW50OEFycmF5KDMyKSxlPTA7ZTxuLmxlbmd0aDtlKyspbltlXT1yWzMyK2VdO3JldHVybntwdWJsaWNLZXk6bixzZWNyZXRLZXk6bmV3IFVpbnQ4QXJyYXkocil9fSxpLnNpZ24ua2V5UGFpci5mcm9tU2VlZD1mdW5jdGlvbihyKXtpZih4cihyKSwzMiE9PXIubGVuZ3RoKXRocm93IG5ldyBFcnJvcigiYmFkIHNlZWQgc2l6ZSIpO2Zvcih2YXIgbj1uZXcgVWludDhBcnJheSgzMiksZT1uZXcgVWludDhBcnJheSg2NCksdD0wO3Q8MzI7dCsrKWVbdF09clt0XTtyZXR1cm4gZ3IobixlLCEwKSx7cHVibGljS2V5Om4sc2VjcmV0S2V5OmV9fSxpLnNpZ24ucHVibGljS2V5TGVuZ3RoPTMyLGkuc2lnbi5zZWNyZXRLZXlMZW5ndGg9NjQsaS5zaWduLnNlZWRMZW5ndGg9MzIsaS5zaWduLnNpZ25hdHVyZUxlbmd0aD02NCxpLmhhc2g9ZnVuY3Rpb24ocil7eHIocik7dmFyIG49bmV3IFVpbnQ4QXJyYXkoNjQpO3JldHVybiB3cihuLHIsci5sZW5ndGgpLG59LGkuaGFzaC5oYXNoTGVuZ3RoPTY0LGkudmVyaWZ5PWZ1bmN0aW9uKHIsbil7cmV0dXJuIHhyKHIsbiksMCE9PXIubGVuZ3RoJiYwIT09bi5sZW5ndGgmJihyLmxlbmd0aD09PW4ubGVuZ3RoJiYwPT09dShyLDAsbiwwLHIubGVuZ3RoKSl9LGkuc2V0UFJORz1mdW5jdGlvbihyKXthPXJ9LGZ1bmN0aW9uKCl7dmFyIG89InVuZGVmaW5lZCIhPXR5cGVvZiBzZWxmP3NlbGYuY3J5cHRvfHxzZWxmLm1zQ3J5cHRvOm51bGw7aWYobyYmby5nZXRSYW5kb21WYWx1ZXMpe2kuc2V0UFJORyhmdW5jdGlvbihyLG4pe3ZhciBlLHQ9bmV3IFVpbnQ4QXJyYXkobik7Zm9yKGU9MDtlPG47ZSs9NjU1MzYpby5nZXRSYW5kb21WYWx1ZXModC5zdWJhcnJheShlLGUrTWF0aC5taW4obi1lLDY1NTM2KSkpO2ZvcihlPTA7ZTxuO2UrKylyW2VdPXRbZV07ZHIodCl9KX1lbHNlInVuZGVmaW5lZCIhPXR5cGVvZiByZXF1aXJlJiYobz1yZXF1aXJlKCJjcnlwdG8iKSkmJm8ucmFuZG9tQnl0ZXMmJmkuc2V0UFJORyhmdW5jdGlvbihyLG4pe3ZhciBlLHQ9by5yYW5kb21CeXRlcyhuKTtmb3IoZT0wO2U8bjtlKyspcltlXT10W2VdO2RyKHQpfSl9KCl9KCJ1bmRlZmluZWQiIT10eXBlb2YgbW9kdWxlJiZtb2R1bGUuZXhwb3J0cz9tb2R1bGUuZXhwb3J0czpzZWxmLm5hY2w9c2VsZi5uYWNsfHx7fSk7';
const requireCjs = createRequire(import.meta.url);
const nacl = loadTweetNaCl();

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function log(message = '') {
  process.stdout.write(`${message}\n`);
}

function info(step, message) {
  log(`[${step}] ${message}`);
}

function redact(text, secrets = []) {
  let output = String(text ?? '');
  for (const secret of secrets) {
    if (typeof secret === 'string' && secret.length >= 6) {
      output = output.split(secret).join('[已隐藏]');
    }
  }
  return output;
}

class UserError extends Error {
  constructor(message, hint = '') {
    super(message);
    this.name = 'UserError';
    this.hint = hint;
  }
}

function printError(error, secrets = []) {
  const message = redact(error?.message || String(error), secrets);
  log(`\n部署未完成：${message}`);
  if (error?.hint) log(`处理建议：${redact(error.hint, secrets)}`);
  if (process.env.IMGBED_DEBUG === '1' && error?.stack) {
    log(redact(error.stack, secrets));
  }
}

function isoNow() {
  return new Date().toISOString();
}

function formatDuration(ms) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)} 分 ${String(seconds % 60).padStart(2, '0')} 秒`;
}

function safeStateDir() {
  if (process.env.IMGBED_STATE_DIR) return path.resolve(process.env.IMGBED_STATE_DIR);
  const base = process.env.LOCALAPPDATA || process.env.APPDATA || path.join(os.homedir(), '.local', 'share');
  return path.join(base, 'LoveNestImgBed');
}

function stateFile() {
  return path.join(safeStateDir(), 'state.json');
}

async function loadState() {
  const file = stateFile();
  try {
    const parsed = JSON.parse(await fs.readFile(file, 'utf8'));
    if (!parsed || typeof parsed !== 'object') throw new Error('not an object');
    return parsed;
  } catch (error) {
    if (error.code === 'ENOENT') return { version: STATE_VERSION };
    throw new UserError(`本地进度文件无法读取：${file}`, `该文件只含非敏感配置。请先备份，然后删除或改名 ${file} 再重试。`);
  }
}

async function saveState(state) {
  const dir = safeStateDir();
  await fs.mkdir(dir, { recursive: true });
  const file = path.join(dir, 'state.json');
  state.version = STATE_VERSION;
  state.updatedAt = isoNow();
  const tmp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(tmp, `${JSON.stringify(state, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
  await fs.rename(tmp, file);
}

function validateWorkerName(value) {
  const name = String(value || '').trim().toLowerCase();
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(name)) {
    throw new UserError(`Worker 名称不合法：${value}`, '名称只能包含小写字母、数字和连字符，长度 1–63，且不能以连字符开头/结尾。');
  }
  return name;
}

function validateBackend(value) {
  const backend = String(value || 'kv').trim().toLowerCase();
  if (!['kv', 'd1'].includes(backend)) throw new UserError(`不支持的数据库后端：${value}`, '仅支持 kv 或 d1。');
  return backend;
}

function parseArgs(argv) {
  const args = { backend: process.env.IMGBED_BACKEND || 'kv', redeploy: process.env.IMGBED_REDEPLOY === '1', help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') args.help = true;
    else if (arg === '--redeploy') args.redeploy = true;
    else if (arg === '--backend') {
      if (!argv[i + 1]) throw new UserError('--backend 缺少参数', '示例：--backend kv 或 --backend d1');
      args.backend = argv[++i];
    } else if (arg.startsWith('--backend=')) args.backend = arg.slice('--backend='.length);
    else throw new UserError(`不认识的参数：${arg}`, '运行 05-deploy-imgbed.bat --help 查看用法。');
  }
  args.backend = validateBackend(args.backend);
  return args;
}

function printHelp() {
  log(`LoveNest 图床一键部署器 v${VERSION}`);
  log('');
  log('用法：05-deploy-imgbed.bat [--backend kv|d1] [--redeploy]');
  log('');
  log('  --backend kv    使用独立 Workers KV 保存元数据（默认，推荐；key 格式与上游 KV 适配器一致）');
  log('  --backend d1    创建 D1 数据库并初始化上游表结构');
  log('  --redeploy      本次部署已成功后，再触发一次新的 GitHub Actions 部署');
  log('');
  log('可选环境变量：');
  log('  CLOUDFLARE_API_TOKEN / IMGBED_CLOUDFLARE_API_TOKEN  Cloudflare API Token（不设则隐藏输入）');
  log('  CLOUDFLARE_ACCOUNT_ID / IMGBED_CF_ACCOUNT_ID        Cloudflare Account ID（多账号时可用）');
  log('  IMGBED_GITHUB_TOKEN / GITHUB_TOKEN / GH_TOKEN       GitHub token（不设则 gh CLI 或浏览器设备码登录）');
  log('  IMGBED_WORKER_NAME                                  Worker 名称，默认 love-imgbed');
  log('  IMGBED_BACKEND                                      默认数据库后端 kv 或 d1');
  log('  IMGBED_WORKERS_SUBDOMAIN                            手工指定 workers.dev 子域（仅当 API 无法读取时）');
  log('  IMGBED_STATE_DIR                                    非敏感进度文件目录（默认 %LOCALAPPDATA%\\LoveNestImgBed）');
  log('  GITHUB_TOKEN / GH_TOKEN                             GitHub token（同上）');
  log('');
  log('凭据只用于本次进程内调用，不会写入 state.json。');
}

// ---------------------------------------------------------------------------
// 输入、网络与通用格式
// ---------------------------------------------------------------------------

async function questionLine(promptText) {
  if (!process.stdin.isTTY) {
    throw new UserError('当前不是交互式终端，无法询问输入。', '请在普通命令提示符窗口中运行脚本，或用环境变量提供所需值。');
  }
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    return (await rl.question(promptText)).trim();
  } finally {
    rl.close();
  }
}

async function questionSecret(promptText) {
  if (!process.stdin.isTTY || typeof process.stdin.setRawMode !== 'function') {
    throw new UserError('当前不是交互式终端，无法安全输入密钥。', '请设置对应环境变量，或在可交互的命令提示符中运行。');
  }
  process.stdout.write(promptText);
  return new Promise((resolve, reject) => {
    const stdin = process.stdin;
    let value = '';
    let settled = false;
    const finish = (error, result = '') => {
      if (settled) return;
      settled = true;
      stdin.removeListener('data', onData);
      try { stdin.setRawMode(false); } catch { /* ignore */ }
      stdin.pause();
      process.stdout.write('\n');
      if (error) reject(error);
      else resolve(result);
    };
    const onData = (chunk) => {
      for (const ch of String(chunk)) {
        if (ch === '\u0003') return finish(new UserError('已取消输入。'));
        if (ch === '\r' || ch === '\n') return finish(null, value.trim());
        if (ch === '\u007f' || ch === '\u0008') {
          if (value.length > 0) {
            value = value.slice(0, -1);
            process.stdout.write('\b \b');
          }
        } else if (ch >= ' ') {
          value += ch;
          process.stdout.write('*');
        }
      }
    };
    stdin.setEncoding('utf8');
    stdin.setRawMode(true);
    stdin.resume();
    stdin.on('data', onData);
  });
}

async function rawRequest(url, options = {}, { timeoutMs = 30000, retries = 2 } = {}) {
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const response = await fetch(url, { ...options, signal: AbortSignal.timeout(timeoutMs) });
      const text = await response.text();
      let data = null;
      if (text) {
        try { data = JSON.parse(text); } catch { /* 保留 text */ }
      }
      if ((response.status === 429 || response.status >= 500) && attempt < retries) {
        const retryAfter = Number(response.headers.get('retry-after'));
        await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter * 1000, 15000) : 800 * (attempt + 1));
        continue;
      }
      return { response, text, data };
    } catch (error) {
      lastError = error;
      if (attempt < retries) {
        await sleep(800 * (attempt + 1));
        continue;
      }
    }
  }
  const reason = lastError?.name === 'TimeoutError' ? '请求超时' : (lastError?.cause?.code || lastError?.message || '网络错误');
  throw new UserError(`无法访问 ${new URL(url).origin}（${reason}）`, '检查本机网络、系统代理、防火墙或 VPN 后重新运行。进度已保存，可从断点继续。');
}

// ---------------------------------------------------------------------------
// TweetNaCl + BLAKE2b-192 + libsodium crypto_box_seal（GitHub Secrets 加密）
// ---------------------------------------------------------------------------

function loadTweetNaCl() {
  const source = Buffer.from(TWEETNACL_BASE64, 'base64').toString('utf8');
  if (!source.startsWith('!function')) throw new Error('内置 TweetNaCl 资源损坏');
  // 只加载我们随脚本发布的固定源码；不加载网络内容，也不传入环境变量。
  const module = { exports: {} };
  const factory = new Function('module', 'exports', 'require', `${source}\n;return module.exports;`);
  return factory(module, module.exports, requireCjs);
}

const BINARY64 = (1n << 64n) - 1n;
const BLAKE2B_IV = [
  0x6a09e667f3bcc908n, 0xbb67ae8584caa73bn, 0x3c6ef372fe94f82bn, 0xa54ff53a5f1d36f1n,
  0x510e527fade682d1n, 0x9b05688c2b3e6c1fn, 0x1f83d9abfb41bd6bn, 0x5be0cd19137e2179n,
];
const BLAKE2B_SIGMA = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
  [14, 10, 4, 8, 9, 15, 13, 6, 1, 12, 0, 2, 11, 7, 5, 3],
  [11, 8, 12, 0, 5, 2, 15, 13, 10, 14, 3, 6, 7, 1, 9, 4],
  [7, 9, 3, 1, 13, 12, 11, 14, 2, 6, 5, 10, 4, 0, 15, 8],
  [9, 0, 5, 7, 2, 4, 10, 15, 14, 1, 11, 12, 6, 8, 3, 13],
  [2, 12, 6, 10, 0, 11, 8, 3, 4, 13, 7, 5, 15, 14, 1, 9],
  [12, 5, 1, 15, 14, 13, 4, 10, 0, 7, 6, 3, 9, 2, 8, 11],
  [13, 11, 7, 14, 12, 1, 3, 9, 5, 0, 15, 4, 8, 6, 2, 10],
  [6, 15, 14, 9, 11, 3, 0, 8, 12, 2, 13, 7, 1, 4, 10, 5],
  [10, 2, 8, 4, 7, 6, 1, 5, 15, 11, 9, 14, 3, 12, 13, 0],
];

function rotr64(value, bits) {
  return ((value >> BigInt(bits)) | (value << BigInt(64 - bits))) & BINARY64;
}

/** BLAKE2b（无密钥，任意 1–64 字节输出），返回 Uint8Array。 */
function blake2b(input, outLen = 64) {
  const bytes = Uint8Array.from(input);
  if (!Number.isInteger(outLen) || outLen < 1 || outLen > 64) throw new Error('BLAKE2b outLen 必须为 1..64');
  const h = BLAKE2B_IV.slice();
  h[0] ^= 0x01010000n ^ BigInt(outLen); // fanout=1, depth=1, keyLen=0
  const blockCount = Math.max(1, Math.ceil(bytes.length / 128));
  let counter = 0n;
  const mix = (v, a, b, c, d, x, y) => {
    v[a] = (v[a] + v[b] + x) & BINARY64;
    v[d] = rotr64(v[d] ^ v[a], 32);
    v[c] = (v[c] + v[d]) & BINARY64;
    v[b] = rotr64(v[b] ^ v[c], 24);
    v[a] = (v[a] + v[b] + y) & BINARY64;
    v[d] = rotr64(v[d] ^ v[a], 16);
    v[c] = (v[c] + v[d]) & BINARY64;
    v[b] = rotr64(v[b] ^ v[c], 63);
  };
  for (let block = 0; block < blockCount; block += 1) {
    const chunk = bytes.subarray(block * 128, Math.min((block + 1) * 128, bytes.length));
    const last = block === blockCount - 1;
    counter += BigInt(chunk.length);
    const m = new Array(16).fill(0n);
    for (let i = 0; i < 16; i += 1) {
      let word = 0n;
      for (let j = 7; j >= 0; j -= 1) {
        const index = i * 8 + j;
        word = (word << 8n) | BigInt(index < chunk.length ? chunk[index] : 0);
      }
      m[i] = word;
    }
    const v = [...h, ...BLAKE2B_IV];
    v[12] ^= counter & BINARY64;
    v[13] ^= (counter >> 64n) & BINARY64;
    if (last) v[14] ^= BINARY64;
    for (let round = 0; round < 12; round += 1) {
      const s = BLAKE2B_SIGMA[round % 10];
      mix(v, 0, 4, 8, 12, m[s[0]], m[s[1]]);
      mix(v, 1, 5, 9, 13, m[s[2]], m[s[3]]);
      mix(v, 2, 6, 10, 14, m[s[4]], m[s[5]]);
      mix(v, 3, 7, 11, 15, m[s[6]], m[s[7]]);
      mix(v, 0, 5, 10, 15, m[s[8]], m[s[9]]);
      mix(v, 1, 6, 11, 12, m[s[10]], m[s[11]]);
      mix(v, 2, 7, 8, 13, m[s[12]], m[s[13]]);
      mix(v, 3, 4, 9, 14, m[s[14]], m[s[15]]);
    }
    for (let i = 0; i < 8; i += 1) h[i] = (h[i] ^ v[i] ^ v[i + 8]) & BINARY64;
  }
  const full = new Uint8Array(64);
  for (let i = 0; i < 8; i += 1) {
    let word = h[i];
    for (let j = 0; j < 8; j += 1) {
      full[i * 8 + j] = Number(word & 0xffn);
      word >>= 8n;
    }
  }
  return full.slice(0, outLen);
}

/** 与 libsodium crypto_box_seal 完全一致：epk(32) || secretbox(MAC 16 || 密文)。 */
function sealBox(message, recipientPublicKey) {
  const publicKey = Uint8Array.from(recipientPublicKey);
  if (publicKey.length !== 32) throw new Error('sealed box 公钥必须为 32 字节');
  const ephemeral = nacl.box.keyPair();
  const nonceInput = new Uint8Array(64);
  nonceInput.set(ephemeral.publicKey, 0);
  nonceInput.set(publicKey, 32);
  const nonce = blake2b(nonceInput, 24);
  const sharedKey = nacl.box.before(publicKey, ephemeral.secretKey);
  const boxed = nacl.secretbox(Uint8Array.from(message), nonce, sharedKey);
  const sealed = new Uint8Array(32 + boxed.length);
  sealed.set(ephemeral.publicKey, 0);
  sealed.set(boxed, 32);
  return sealed;
}

// ---------------------------------------------------------------------------
// GitHub
// ---------------------------------------------------------------------------

class GitHubApi {
  constructor(token, base = DEFAULT_GITHUB_API) {
    this.token = token;
    this.base = base.replace(/\/+$/, '');
  }

  async request(method, apiPath, { body, raw = false, ok = null, timeoutMs = 30000, retries = 2 } = {}) {
    const url = apiPath.startsWith('http') ? apiPath : `${this.base}${apiPath}`;
    const headers = {
      Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json',
      Authorization: `Bearer ${this.token}`,
      'User-Agent': 'LoveNest-ImgBed-OneClick',
      'X-GitHub-Api-Version': '2022-11-28',
    };
    let payload;
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      payload = JSON.stringify(body);
    }
    const { response, data, text } = await rawRequest(url, { method, headers, body: payload }, { timeoutMs, retries });
    const accepted = ok ? ok.includes(response.status) : response.ok;
    if (!accepted) {
      const message = data?.message || text.trim().slice(0, 300) || response.statusText || 'GitHub API 请求失败';
      let hint = '';
      if (response.status === 401) hint = 'GitHub 登录已失效。重新运行脚本，用浏览器设备码登录，或更新 IMGBED_GITHUB_TOKEN。';
      else if (response.status === 403 || response.status === 404) hint = '请确认 token 属于目标仓库所有者并有 repo、workflow 权限（细粒度 token 还需 Actions/Secrets 与 Administration 写权限），以及该仓库未被归档或禁用 Actions。';
      else if (response.status === 429 || response.headers.get('x-ratelimit-remaining') === '0') {
        const reset = Number(response.headers.get('x-ratelimit-reset'));
        hint = Number.isFinite(reset) && reset > 0 ? `GitHub API 限额已用尽，约在 ${new Date(reset * 1000).toLocaleString()} 重置，之后重新运行即可继续。` : 'GitHub API 请求过于频繁，稍后重新运行即可继续。';
      }
      throw new UserError(`GitHub ${method} ${apiPath.replace(/\?.*$/, '')} 失败（HTTP ${response.status}）：${redact(message, [this.token])}`, hint);
    }
    return { status: response.status, headers: response.headers, data, text, url };
  }
}

function getGhCliToken() {
  try {
    const result = spawnSync('gh', ['auth', 'token', '--hostname', 'github.com'], {
      encoding: 'utf8', timeout: 12000, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'],
    });
    if (result.status === 0 && typeof result.stdout === 'string' && result.stdout.trim()) return result.stdout.trim();
  } catch { /* gh 未安装或不可用 */ }
  return '';
}

async function githubDeviceFlow() {
  const clientId = process.env.GITHUB_OAUTH_CLIENT_ID || DEFAULT_GH_DEVICE_CLIENT_ID;
  const form = new URLSearchParams({ client_id: clientId, scope: 'repo workflow' });
  const start = await rawRequest('https://github.com/login/device/code', {
    method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' }, body: form,
  });
  if (!start.response.ok || !start.data?.device_code) {
    throw new UserError(`GitHub 设备登录启动失败：${start.data?.error_description || start.data?.error || start.response.status}`, '检查网络或代理，或先设置 GITHUB_TOKEN 后重试。');
  }
  const { device_code: deviceCode, user_code: userCode, verification_uri: verificationUri, interval = 5, expires_in: expiresIn = 900 } = start.data;
  log('');
  log('请完成 GitHub 登录（只需一次；脚本不会读取你的 GitHub 密码）：');
  log(`  1. 打开浏览器：${verificationUri || 'https://github.com/login/device'}`);
  log(`  2. 输入一次性设备码：${userCode}`);
  log('  3. 确认授权给 GitHub CLI（公开 OAuth 应用），并授权 repo、workflow 权限。');
  if (process.platform === 'win32' && process.env.IMGBED_NO_BROWSER !== '1') {
    try {
      spawnSync('cmd', ['/c', 'start', '', verificationUri || 'https://github.com/login/device'], { stdio: 'ignore', windowsHide: true, timeout: 5000 });
    } catch { /* 浏览器未打开时用户可手动复制地址 */ }
  }
  let waitSeconds = Number(interval) || 5;
  const deadline = Date.now() + (Number(expiresIn) || 900) * 1000;
  while (Date.now() < deadline) {
    await sleep(waitSeconds * 1000);
    const poll = await rawRequest('https://github.com/login/oauth/access_token', {
      method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: clientId, device_code: deviceCode, grant_type: 'urn:ietf:params:oauth:grant-type:device_code' }),
    });
    if (poll.data?.access_token) return poll.data.access_token;
    const code = poll.data?.error;
    if (code === 'authorization_pending') continue;
    if (code === 'slow_down') { waitSeconds += 5; continue; }
    if (code === 'expired_token') throw new UserError('GitHub 设备码已过期。', '重新运行脚本可获取新的设备码。');
    if (code === 'access_denied') throw new UserError('GitHub 登录被拒绝或取消。', '重新运行脚本，在浏览器中点击授权。');
    throw new UserError(`GitHub 设备登录失败：${poll.data?.error_description || code || poll.response.status}`, '稍后重试，或改用 IMGBED_GITHUB_TOKEN。');
  }
  throw new UserError('等待 GitHub 授权超时。', '重新运行脚本获取新设备码。');
}

async function authenticateGitHub() {
  const envToken = process.env.IMGBED_GITHUB_TOKEN || process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  if (envToken) {
    const api = new GitHubApi(envToken.trim(), process.env.IMGBED_GITHUB_API_BASE || DEFAULT_GITHUB_API);
    const user = await getGitHubUser(api);
    return { api, user, token: envToken.trim(), source: '环境变量' };
  }
  const ghToken = getGhCliToken();
  if (ghToken) {
    const api = new GitHubApi(ghToken, process.env.IMGBED_GITHUB_API_BASE || DEFAULT_GITHUB_API);
    try {
      const user = await getGitHubUser(api);
      log(`已复用本机 gh CLI 的 GitHub 登录：${user.login}`);
      return { api, user, token: ghToken, source: 'gh CLI' };
    } catch (error) {
      log(`本机 gh CLI token 不可用（${redact(error.message, [ghToken])}），改用浏览器设备码登录。`);
    }
  }
  log('未检测到可用的 GitHub 登录，开始浏览器设备码登录……');
  const token = await githubDeviceFlow();
  const api = new GitHubApi(token, process.env.IMGBED_GITHUB_API_BASE || DEFAULT_GITHUB_API);
  const user = await getGitHubUser(api);
  log(`GitHub 登录成功：${user.login}`);
  return { api, user, token, source: '设备码' };
}

async function getGitHubUser(api) {
  const result = await api.request('GET', '/user');
  if (!result.data?.login) throw new UserError('GitHub 没有返回用户信息。');
  return result.data;
}

function isRelatedFork(repo) {
  if (!repo || !repo.fork) return false;
  return RELATED_UPSTREAMS.has(repo.parent?.full_name) || RELATED_UPSTREAMS.has(repo.source?.full_name);
}

async function ensureFork(api, login, state, upstream) {
  if (state.github?.fullName && state.github.login === login) {
    const saved = await api.request('GET', `/repos/${state.github.fullName}`, { ok: [200, 404] });
    if (saved.status === 200 && saved.data?.permissions?.push !== false) {
      log(`复用本机进度中记录的仓库：${saved.data.full_name}`);
      return saved.data;
    }
  }
  // 用户可能已经手动 fork 并改了仓库名：先在后代关系里找，绝不误用同名普通仓库。
  for (let page = 1; page <= 5; page += 1) {
    const listed = await api.request('GET', `/user/repos?per_page=100&page=${page}&affiliation=owner&sort=updated`);
    const repos = Array.isArray(listed.data) ? listed.data : [];
    const existing = repos.find(isRelatedFork);
    if (existing) {
      log(`发现已有的 CloudFlare-ImgBed fork：${existing.full_name}`);
      return existing;
    }
    if (repos.length < 100) break;
  }
  for (const candidateName of ['CloudFlare-ImgBed', 'CloudFlare-ImgBed-love', 'love-imgbed']) {
    const check = await api.request('GET', `/repos/${login}/${candidateName}`, { ok: [200, 404] });
    if (check.status === 200) {
      if (isRelatedFork(check.data)) return check.data;
      continue; // 同名但不是 ImgBed fork，换一个 fork 名称。
    }
    log('正在 GitHub 创建你的 CloudFlare-ImgBed fork……');
    const created = await api.request('POST', `/repos/${upstream}/forks`, {
      body: { name: candidateName, default_branch_only: true }, ok: [201, 202, 422], retries: 0,
    });
    if (created.status === 422) continue;
    for (let attempt = 0; attempt < 30; attempt += 1) {
      const ready = await api.request('GET', `/repos/${login}/${candidateName}`, { ok: [200, 404] });
      if (ready.status === 200 && ready.data?.default_branch) {
        log(`Fork 已创建：${ready.data.full_name}`);
        return ready.data;
      }
      await sleep(2000);
    }
    throw new UserError('GitHub fork 创建超时。', '打开 GitHub 查看该仓库是否已出现，然后重新运行脚本继续。');
  }
  throw new UserError('无法创建 fork：你的账号下存在同名但非 CloudFlare-ImgBed 的仓库。', '请先重命名或删除冲突的同名普通仓库，再重新运行。');
}

async function ensureDeploymentWorkflow(api, repo) {
  const fullName = repo.full_name;
  const branch = repo.default_branch || 'main';
  const workflowPath = `/repos/${fullName}/actions/workflows/${WORKFLOW_FILE}`;
  let workflow = await api.request('GET', workflowPath, { ok: [200, 404] });
  if (workflow.status === 200) return { branch, workflowUrl: workflow.data.html_url };

  // 老的或未同步的 fork 可能还没有 Worker 部署工作流；仅在这种情况下尝试快进同步。
  log('当前 fork 缺少 deploy-worker.yml，尝试与上游同步……');
  const synced = await api.request('POST', `/repos/${fullName}/merge-upstream`, { body: { branch }, ok: [200, 409] });
  if (synced.status === 200) {
    workflow = await api.request('GET', workflowPath, { ok: [200, 404] });
    if (workflow.status === 200) return { branch, workflowUrl: workflow.data.html_url };
  }
  throw new UserError('你的 fork 中没有 CloudFlare-ImgBed 的 Worker 部署工作流。', '请删除旧 fork 后重新运行，或在 GitHub 网页手动 Sync fork 到 Bingak/CloudFlare-ImgBed 的 main 分支。');
}

async function enableRepositoryActions(api, fullName) {
  const result = await api.request('PUT', `/repos/${fullName}/actions/permissions`, { body: { enabled: true }, ok: [200, 202, 204, 403, 404, 409] });
  if (![200, 202, 204].includes(result.status)) {
    log(`提示：无法通过 API 自动启用 Actions（HTTP ${result.status}），稍后直接尝试触发；若失败请到仓库 Actions 页面手动 Enable。`);
  }
}

async function fetchRawFile(api, fullName, filePath, ref) {
  const encoded = filePath.split('/').map(encodeURIComponent).join('/');
  const result = await api.request('GET', `/repos/${fullName}/contents/${encoded}?ref=${encodeURIComponent(ref)}`, { raw: true, timeoutMs: 30000 });
  return result.text;
}

async function putEncryptedSecret(api, fullName, secretName, value, publicKey) {
  const sealed = sealBox(Buffer.from(value, 'utf8'), Buffer.from(publicKey.key, 'base64'));
  const result = await api.request('PUT', `/repos/${fullName}/actions/secrets/${encodeURIComponent(secretName)}`, {
    body: { encrypted_value: Buffer.from(sealed).toString('base64'), key_id: publicKey.key_id }, ok: [200, 201, 204],
  });
  if (![200, 201, 204].includes(result.status)) throw new Error(`Unexpected secret status ${result.status}`);
}

async function deleteGitHubSecret(api, fullName, secretName) {
  const result = await api.request('DELETE', `/repos/${fullName}/actions/secrets/${encodeURIComponent(secretName)}`, { ok: [204, 404] });
  if (result.status === 204) log(`  · 已清除不再使用的旧 Secret：${secretName}`);
}

async function uploadSecrets(api, fullName, entries) {
  const keyResult = await api.request('GET', `/repos/${fullName}/actions/secrets/public-key`);
  if (!keyResult.data?.key || !keyResult.data?.key_id) throw new UserError('GitHub 没有返回 Actions Secrets 加密公钥。', '确认仓库存在且 token 有 Administration 读写权限。');
  for (const [name, value] of entries) {
    await putEncryptedSecret(api, fullName, name, String(value), keyResult.data);
    log(`  · 已写入 GitHub Actions Secret：${name}`);
  }
}

async function listWorkflowRuns(api, fullName, branch) {
  const result = await api.request('GET', `/repos/${fullName}/actions/workflows/${WORKFLOW_FILE}/runs?branch=${encodeURIComponent(branch)}&event=workflow_dispatch&per_page=30`);
  return Array.isArray(result.data?.workflow_runs) ? result.data.workflow_runs : [];
}

async function findWorkflowRun(api, fullName, branch, startedAtSec, minRunId = 0) {
  const runs = await listWorkflowRuns(api, fullName, branch);
  return runs.find((run) => {
    const created = Math.floor(new Date(run.created_at).getTime() / 1000);
    return Number(run.id) > minRunId && Number.isFinite(created) && created >= startedAtSec - 45;
  }) || null;
}

async function waitForWorkflow(api, fullName, run, state, timeoutMs, pollMs) {
  const started = Date.now();
  let lastStatus = '';
  let lastPrint = 0;
  while (true) {
    const result = await api.request('GET', `/repos/${fullName}/actions/runs/${run.id}`);
    const current = result.data;
    const status = current.status || 'unknown';
    const conclusion = current.conclusion || '';
    state.run = {
      id: run.id,
      url: current.html_url || run.html_url,
      status,
      conclusion,
      startedAt: current.run_started_at || current.created_at,
      backend: state.run?.backend || state.backend || 'kv',
    };
    await saveState(state);
    if (status !== lastStatus || Date.now() - lastPrint >= 30000) {
      log(`  · Actions 状态：${status}${conclusion ? ` / ${conclusion}` : ''}（已等待 ${formatDuration(Date.now() - started)}）`);
      lastStatus = status;
      lastPrint = Date.now();
    }
    if (status === 'completed') {
      state.run.finishedAt = isoNow();
      await saveState(state);
      if (conclusion === 'success') return current;
      let failedSteps = '';
      try {
        const jobs = await api.request('GET', `/repos/${fullName}/actions/runs/${run.id}/jobs?per_page=100`);
        const failed = (jobs.data?.jobs || []).filter((job) => job.conclusion && job.conclusion !== 'success').flatMap((job) => (job.steps || []).filter((step) => step.conclusion && step.conclusion !== 'success' && step.conclusion !== 'skipped').map((step) => `${job.name} → ${step.name}`));
        if (failed.length) failedSteps = `失败步骤：${failed.join('；')}。`;
      } catch { /* 日志链接仍可使用 */ }
      throw new UserError(
        `GitHub Actions 部署结束但结论为 ${conclusion || '失败'}。${failedSteps}`,
        `先查看运行日志：${state.run.url || run.html_url}。常见原因：Cloudflare token 缺 Workers Scripts/KV(或 D1) 编辑权限、GitHub token 无 repo+workflow 权限、Actions 被组织策略禁用。修正后重新运行脚本，会重新触发部署。`,
      );
    }
    if (Date.now() - started > timeoutMs) {
      throw new UserError(
        `等待 GitHub Actions 超时（运行仍在 ${status}）。`,
        `进度已保存。稍后重新运行脚本会继续查询这次运行，不会重复创建资源或重复部署：${state.run.url || run.html_url}`,
      );
    }
    await sleep(pollMs);
  }
}

async function dispatchDeployment(api, fullName, branch, workerName) {
  const existingRuns = await listWorkflowRuns(api, fullName, branch);
  const baselineMaxId = Math.max(0, ...existingRuns.map((item) => Number(item.id) || 0));
  const startedAtSec = Math.floor(Date.now() / 1000);
  const result = await api.request('POST', `/repos/${fullName}/actions/workflows/${WORKFLOW_FILE}/dispatches`, {
    body: { ref: branch, inputs: { worker_name: workerName } }, ok: [200, 201, 204, 403, 404, 409, 422], retries: 0,
  });
  if (![200, 201, 204].includes(result.status)) {
    throw new UserError(`无法触发 GitHub Actions 工作流（HTTP ${result.status}）。`, '确认 fork 的 Actions 已启用、token 有 repo 与 workflow 权限，且 deploy-worker.yml 存在并支持 workflow_dispatch。也可打开仓库 Actions 页面手动 Run workflow，然后重新运行本脚本接管等待。');
  }
  const deadline = Date.now() + 90000;
  while (Date.now() < deadline) {
    const run = await findWorkflowRun(api, fullName, branch, startedAtSec, baselineMaxId);
    if (run) return run;
    await sleep(2000);
  }
  throw new UserError('已触发工作流，但 90 秒内没有查到对应运行记录。', `打开 https://github.com/${fullName}/actions 查看。若 Actions 被禁用，请先启用后重新运行脚本。`);
}

// ---------------------------------------------------------------------------
// Cloudflare
// ---------------------------------------------------------------------------

class CloudflareApi {
  constructor(token, base = DEFAULT_CLOUDFLARE_API) {
    this.token = token;
    this.base = base.replace(/\/+$/, '');
  }

  async request(method, apiPath, { body, timeoutMs = 30000, retries = 2 } = {}) {
    const url = `${this.base}${apiPath}`;
    const headers = { Authorization: `Bearer ${this.token}`, Accept: 'application/json' };
    let payload;
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      payload = JSON.stringify(body);
    }
    const { response, data, text } = await rawRequest(url, { method, headers, body: payload }, { timeoutMs, retries });
    if (!response.ok || data?.success === false) {
      const messages = Array.isArray(data?.errors) ? data.errors.map((item) => `${item.code ? `${item.code}: ` : ''}${item.message}`).join('；') : '';
      const shown = redact(messages || text.trim().slice(0, 300) || response.statusText, [this.token]);
      let hint = '';
      if (response.status === 401) hint = 'Cloudflare API Token 无效或已过期，请重新创建并粘贴。';
      else if (response.status === 403) hint = 'Token 权限不足。请为 Token 增加：Workers Scripts Edit、Workers KV Storage Edit、D1 Edit（使用 D1 时），以及 Account Settings Read（用于自动列出账号）；或直接设置 CLOUDFLARE_ACCOUNT_ID。';
      throw new UserError(`Cloudflare ${method} ${apiPath.split('?')[0]} 失败（HTTP ${response.status}）：${shown}`, hint);
    }
    return { data, result: data?.result };
  }
}

async function getCloudflareToken() {
  const envToken = process.env.IMGBED_CLOUDFLARE_API_TOKEN || process.env.CLOUDFLARE_API_TOKEN || process.env.CF_API_TOKEN || process.env.CLOUDFLARE_BEARER_TOKEN || process.env.CLOUDFLARE_OAUTH_TOKEN;
  if (envToken?.trim()) return envToken.trim();
  log('');
  log('需要 Cloudflare API Token 来创建 KV/D1 并把部署凭据交给 GitHub Actions。');
  log('请到 Cloudflare 控制台 → My Profile → API Tokens → Create Token → Custom token 创建；不会索取你的 Cloudflare 账号密码。');
  return questionSecret('粘贴 Cloudflare API Token（输入时不回显）：');
}

function cloudflareBase() {
  return (process.env.IMGBED_CLOUDFLARE_API_BASE || DEFAULT_CLOUDFLARE_API).replace(/\/+$/, '');
}

async function verifyCloudflareToken(cf) {
  const verified = await cf.request('GET', '/user/tokens/verify');
  if (verified.result?.status && verified.result.status !== 'active') {
    throw new UserError(`Cloudflare API Token 状态为 ${verified.result.status}。`, '在 Cloudflare 控制台重新创建或激活 Token。');
  }
}

async function resolveCloudflareAccount(cf) {
  const envAccount = process.env.CLOUDFLARE_ACCOUNT_ID || process.env.IMGBED_CF_ACCOUNT_ID || process.env.CF_ACCOUNT_ID;
  if (envAccount?.trim()) {
    const id = envAccount.trim().toLowerCase();
    if (!/^[a-f0-9]{32}$/.test(id)) throw new UserError('CLOUDFLARE_ACCOUNT_ID 格式不正确。', 'Account ID 是 Cloudflare 控制台 URL 中 32 位十六进制字符串。');
    return { id, name: process.env.IMGBED_CF_ACCOUNT_NAME || '' };
  }
  let accounts = [];
  try {
    for (let page = 1; page <= 10; page += 1) {
      const listed = await cf.request('GET', `/accounts?per_page=50&page=${page}`);
      const batch = Array.isArray(listed.result) ? listed.result : [];
      accounts.push(...batch.map((item) => ({ id: item.id, name: item.name || '' })));
      if (batch.length < 50) break;
    }
  } catch (error) {
    if (error instanceof UserError) {
      const manual = process.env.IMGBED_NONINTERACTIVE === '1' ? '' : await questionLine('无法自动列出 Cloudflare 账号。若你知道 32 位 Account ID，请粘贴；留空则退出：').catch(() => '');
      if (/^[a-f0-9]{32}$/i.test(manual)) return { id: manual.toLowerCase(), name: '' };
      throw new UserError(`${error.message} 未能自动读取账号列表。`, '请给 Token 加上 Account Settings Read，或设置环境变量 CLOUDFLARE_ACCOUNT_ID（可在 Cloudflare 控制台网址或账户概览找到）。');
    }
    throw error;
  }
  if (accounts.length === 0) {
    const manual = process.env.IMGBED_NONINTERACTIVE === '1' ? '' : await questionLine('没有读到 Cloudflare 账号。请粘贴 32 位 Account ID（留空退出）：').catch(() => '');
    if (/^[a-f0-9]{32}$/i.test(manual)) return { id: manual.toLowerCase(), name: '' };
    throw new UserError('Cloudflare 账号列表为空。', '确认 Token 属于有 Workers 权限的账号并加上 Account Settings Read，或设置 CLOUDFLARE_ACCOUNT_ID 后重跑。');
  }
  accounts = [...new Map(accounts.map((item) => [item.id, item])).values()];
  if (accounts.length === 1) {
    log(`Cloudflare 账号：${accounts[0].name || accounts[0].id}`);
    return accounts[0];
  }
  log('检测到多个 Cloudflare 账号：');
  accounts.forEach((account, index) => log(`  ${index + 1}. ${account.name || '(未命名)'}  ${account.id}`));
  const answer = await questionLine('请输入要部署到的账号序号（回车默认 1）：');
  const index = answer ? Number.parseInt(answer, 10) - 1 : 0;
  if (!Number.isInteger(index) || index < 0 || index >= accounts.length) throw new UserError('账号序号无效。');
  return accounts[index];
}

async function ensureKvNamespace(cf, accountId, title, saved) {
  if (saved?.id) {
    const current = await cf.request('GET', `/accounts/${accountId}/storage/kv/namespaces/${saved.id}`).catch(() => null);
    if (current?.result?.id) return { id: current.result.id, title: current.result.title || title };
  }
  let found = null;
  for (let page = 1; page <= 20; page += 1) {
    const listed = await cf.request('GET', `/accounts/${accountId}/storage/kv/namespaces?per_page=100&page=${page}`);
    const batch = Array.isArray(listed.result) ? listed.result : [];
    found = batch.find((item) => item.title === title);
    if (found || batch.length < 100) break;
  }
  if (!found) {
    log(`正在创建 Workers KV 命名空间：${title}`);
    const created = await cf.request('POST', `/accounts/${accountId}/storage/kv/namespaces`, { body: { title }, retries: 0 });
    found = created.result;
  } else {
    log(`复用已有 Workers KV 命名空间：${found.title}`);
  }
  if (!found?.id) throw new UserError('Cloudflare 创建 KV 命名空间后没有返回 ID。');
  return { id: found.id, title: found.title || title };
}

async function ensureD1Database(cf, accountId, name, saved) {
  if (saved?.id) {
    const current = await cf.request('GET', `/accounts/${accountId}/d1/database/${saved.id}`).catch(() => null);
    if (current?.result?.uuid || current?.result?.id) return { id: current.result.uuid || current.result.id, name: current.result.name || name };
  }
  let found = null;
  for (let page = 1; page <= 10; page += 1) {
    const listed = await cf.request('GET', `/accounts/${accountId}/d1/database?page=${page}&per_page=100`);
    const batch = Array.isArray(listed.result) ? listed.result : [];
    found = batch.find((item) => item.name === name);
    if (found || batch.length < 100) break;
  }
  if (!found) {
    log(`正在创建 D1 数据库：${name}`);
    const created = await cf.request('POST', `/accounts/${accountId}/d1/database`, { body: { name }, retries: 0 });
    found = created.result;
  } else {
    log(`复用已有 D1 数据库：${found.name}`);
  }
  const id = found?.uuid || found?.id;
  if (!id) throw new UserError('Cloudflare 创建 D1 数据库后没有返回 ID。');
  return { id, name: found.name || name };
}

/**
 * 把上游 init.sql 拆成可逐条提交给 D1 REST API 的语句。
 * 处理引号、行注释、块注释，以及 CREATE TRIGGER … BEGIN … END 内部的分号。
 */
function splitSqlStatements(sql) {
  const text = String(sql);
  const statements = [];
  let start = 0;
  let quote = '';
  let bracket = false;
  let lineComment = false;
  let blockComment = false;
  let isTrigger = false;
  let inTriggerBody = false;
  let triggerEnded = false;
  let caseDepth = 0;
  let leadingWords = [];

  const reset = (nextStart) => { start = nextStart; isTrigger = false; inTriggerBody = false; triggerEnded = false; caseDepth = 0; leadingWords = []; };
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    const next = text[i + 1];
    if (lineComment) { if (ch === '\n') lineComment = false; continue; }
    if (blockComment) { if (ch === '*' && next === '/') { blockComment = false; i += 1; } continue; }
    if (quote) {
      if (ch === quote) {
        if (next === quote) i += 1;
        else quote = '';
      }
      continue;
    }
    if (bracket) { if (ch === ']') bracket = false; continue; }
    if (ch === '-' && next === '-') { lineComment = true; i += 1; continue; }
    if (ch === '/' && next === '*') { blockComment = true; i += 1; continue; }
    if (ch === "'" || ch === '"' || ch === '`') { quote = ch; continue; }
    if (ch === '[') { bracket = true; continue; }
    if (/[A-Za-z_]/.test(ch)) {
      let end = i + 1;
      while (end < text.length && /[A-Za-z0-9_]/.test(text[end])) end += 1;
      const word = text.slice(i, end).toUpperCase();
      if (!isTrigger && leadingWords.length < 3) {
        leadingWords.push(word);
        if (leadingWords.join(' ') === 'CREATE TRIGGER' || leadingWords.join(' ') === 'CREATE TEMP TRIGGER' || leadingWords.join(' ') === 'CREATE TEMPORARY TRIGGER') isTrigger = true;
      } else if (isTrigger) {
        if (word === 'BEGIN' && !inTriggerBody) inTriggerBody = true;
        else if (word === 'CASE' && inTriggerBody) caseDepth += 1;
        else if (word === 'END' && inTriggerBody) {
          if (caseDepth > 0) caseDepth -= 1;
          else triggerEnded = true;
        }
      }
      i = end - 1;
      continue;
    }
    if (ch === ';' && (!isTrigger || triggerEnded)) {
      const statement = text.slice(start, i + 1).trim();
      if (statement && !/^(?:--[^\n]*\n?\s*)+$/.test(statement)) statements.push(statement);
      reset(i + 1);
    }
  }
  const tail = text.slice(start).trim();
  if (tail && !/^(?:--[^\n]*\n?\s*|[\s;])+$/.test(tail)) statements.push(tail);
  return statements;
}

async function executeD1Sql(cf, accountId, databaseId, sql) {
  const result = await cf.request('POST', `/accounts/${accountId}/d1/database/${databaseId}/query`, { body: { sql } });
  const rows = Array.isArray(result.result) ? result.result : [];
  if (rows.some((item) => item.success === false)) {
    const messages = rows.filter((item) => item.success === false).map((item) => item.error || item.messages?.map((m) => m.message).join('; ')).filter(Boolean).join('；');
    throw new UserError(`D1 执行 SQL 失败：${messages || '未知错误'}`, '确认 token 有 D1 Edit 权限；修复后重新运行脚本（建表语句均为 IF NOT EXISTS，可安全重试）。');
  }
}

async function initializeD1(api, cf, accountId, databaseId, state, repo, branch) {
  if (state.d1SchemaVersion === D1_SCHEMA_VERSION) {
    log('D1 表结构已初始化过，跳过重复执行。');
    return;
  }
  log('正在读取上游 database/init.sql 并初始化 D1 表结构（幂等，不删除数据）……');
  const sql = await fetchRawFile(api, repo, 'database/init.sql', branch);
  const statements = splitSqlStatements(sql);
  if (statements.length < 10) throw new UserError('上游 database/init.sql 内容异常，未找到预期建表语句。', '确认 fork 与上游结构一致，或稍后重试。');
  for (const statement of statements) await executeD1Sql(cf, accountId, databaseId, statement);
  const verify = await cf.request('POST', `/accounts/${accountId}/d1/database/${databaseId}/query`, {
    body: { sql: "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('files','settings','index_operations','index_metadata','other_data') ORDER BY name" },
  });
  const rows = Array.isArray(verify.result?.[0]?.results) ? verify.result[0].results : [];
  const names = new Set(rows.map((row) => row.name));
  for (const expected of ['files', 'settings', 'index_operations', 'index_metadata', 'other_data']) {
    if (!names.has(expected)) throw new UserError(`D1 初始化后缺少数据表：${expected}`, '重新运行脚本以重试初始化；若仍失败请检查 Cloudflare D1 控制台。');
  }
  state.d1SchemaVersion = D1_SCHEMA_VERSION;
  await saveState(state);
  log(`D1 表结构初始化完成（${statements.length} 条语句）。`);
}

async function getWorkersSubdomain(cf, accountId) {
  if (process.env.IMGBED_WORKERS_SUBDOMAIN) return process.env.IMGBED_WORKERS_SUBDOMAIN.trim();
  try {
    const response = await cf.request('GET', `/accounts/${accountId}/workers/subdomain`);
    return response.result?.subdomain || '';
  } catch { return ''; }
}

async function verifyWorkerUrl(url) {
  const deadline = Date.now() + Number(process.env.IMGBED_VERIFY_TIMEOUT_MS || 60000);
  let last = '';
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(12000), headers: { 'User-Agent': 'LoveNest-ImgBed-OneClick-Verify' } });
      if (response.status < 500) return { ok: true, status: response.status };
      last = `HTTP ${response.status}`;
    } catch (error) {
      last = error?.cause?.code || error?.name || error?.message || '网络错误';
    }
    await sleep(2500);
  }
  return { ok: false, detail: last || '无响应' };
}

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------

async function main(argv = process.argv.slice(2)) {
  const nodeMajor = Number(process.versions.node.split('.')[0]);
  if (!Number.isInteger(nodeMajor) || nodeMajor < 20) {
    printError(new UserError(`当前 Node.js 版本为 ${process.versions.node}，版本过旧。`, '请安装 Node.js 20 LTS 或更新版本，重新打开终端后再运行脚本。'));
    process.exitCode = 1;
    return;
  }
  const args = parseArgs(argv);
  if (args.help) { printHelp(); return; }
  log('==============================================');
  log('  LoveNest · CloudFlare-ImgBed 图床一键部署器');
  log(`  v${VERSION} | 数据库后端：${args.backend.toUpperCase()}`);
  log('==============================================');
  const workerName = validateWorkerName(process.env.IMGBED_WORKER_NAME || DEFAULT_WORKER_NAME);
  const upstream = (process.env.IMGBED_UPSTREAM || DEFAULT_UPSTREAM).replace(/^\/+|\/+$/g, '');
  const pollMs = Math.max(1000, Number(process.env.IMGBED_POLL_MS || 5000));
  const waitTimeoutMs = Math.max(5000, Number(process.env.IMGBED_WAIT_TIMEOUT_MS || 900000));
  const state = await loadState();
  let secretsForRedaction = [];

  try {
    info('1/7', '登录 GitHub……');
    const github = await authenticateGitHub();
    const { api, user, token: ghToken } = github;
    secretsForRedaction.push(ghToken);

    info('2/7', '准备你的 CloudFlare-ImgBed fork……');
    const repo = await ensureFork(api, user.login, state, upstream);
    const fullName = repo.full_name;
    state.github = { login: user.login, fullName, htmlUrl: repo.html_url || `https://github.com/${fullName}` };
    const workflowInfo = await ensureDeploymentWorkflow(api, repo);
    state.github.branch = workflowInfo.branch;
    await saveState(state);
    log(`仓库：${fullName}（分支 ${workflowInfo.branch}）`);

    info('3/7', '登录 Cloudflare 并确认账号……');
    const cfToken = await getCloudflareToken();
    if (!cfToken) throw new UserError('没有提供 Cloudflare API Token。');
    secretsForRedaction.push(cfToken);
    const cf = new CloudflareApi(cfToken, cloudflareBase());
    await verifyCloudflareToken(cf);
    const account = await resolveCloudflareAccount(cf);
    const accountId = account.id;
    const sameAccount = state.cloudflare?.accountId === accountId;
    if (!sameAccount) {
      // 上一次进度属于另一个 Cloudflare 账号：不复用它的资源/工作流，避免误操作。
      state.resources = {};
      state.run = null;
      state.worker = null;
      state.d1SchemaVersion = null;
    }
    state.cloudflare = { accountId, name: account.name || '', subdomain: (sameAccount ? state.cloudflare?.subdomain : '') || '' };
    await saveState(state);

    // 在改资源或重发工作流之前，先接管上次尚未结束的 Actions 运行。
    const previousBackend = state.run?.backend || state.backend || 'kv';
    if (state.run?.id && state.github.fullName === fullName && state.run.status !== 'completed') {
      info('4/7', `发现上次尚未结束的 GitHub Actions 运行 #${state.run.id}，继续等待（不会重复部署）……`);
      const resumed = await waitForWorkflow(api, fullName, { id: state.run.id, html_url: state.run.url }, state, waitTimeoutMs, pollMs);
      log(`GitHub Actions 部署成功：${resumed.html_url}`);
      if (previousBackend === args.backend) {
        await printCompletion({ state, workerName, cf, accountId, args: { ...args, backend: previousBackend }, fullName, workflowInfo });
        return;
      }
      log(`上次是 ${previousBackend.toUpperCase()} 部署；本次要求 ${args.backend.toUpperCase()}，正在继续切换后端并重新部署。`);
    }
    if (state.run?.status === 'completed' && state.run.conclusion === 'success' && state.resources && state.backend === args.backend && !args.redeploy) {
      info('4/7', '检测到上次已经部署成功；本次只需验证访问地址，不重复消耗构建资源。');
      await printCompletion({ state, workerName, cf, accountId, args, fullName, workflowInfo });
      return;
    }
    if (state.run?.status === 'completed' && state.run.conclusion === 'success' && state.backend && state.backend !== args.backend) {
      log(`检测到上次使用 ${state.backend.toUpperCase()}，本次切换到 ${args.backend.toUpperCase()}；将清除旧后端对应的 Secret 后重新部署。`);
    } else if (state.run?.status === 'completed' && state.run.conclusion === 'success' && args.redeploy) {
      log('收到 --redeploy：保留现有资源，重新触发一次部署。');
    }

    info('4/7', `准备 Cloudflare ${args.backend.toUpperCase()} 元数据资源……`);
    state.resources ||= {};
    const resourceStem = workerName.slice(0, 60);
    let secretEntries = [['CLOUDFLARE_API_TOKEN', cfToken], ['CLOUDFLARE_ACCOUNT_ID', accountId]];
    if (args.backend === 'kv') {
      const kv = await ensureKvNamespace(cf, accountId, `${resourceStem}-kv`, state.resources.kv);
      state.resources.kv = kv;
      delete state.resources.d1;
      secretEntries.push(['KV_NAMESPACE_ID', kv.id]);
      log(`KV 命名空间：${kv.title}（${kv.id}）`);
    } else {
      const previousD1Id = state.resources.d1?.id;
      const d1 = await ensureD1Database(cf, accountId, `${resourceStem}-d1`, state.resources.d1);
      state.resources.d1 = d1;
      delete state.resources.kv;
      secretEntries.push(['D1_DATABASE_ID', d1.id]);
      log(`D1 数据库：${d1.name}（${d1.id}）`);
      if (previousD1Id && previousD1Id !== d1.id) delete state.d1SchemaVersion;
      await initializeD1(api, cf, accountId, d1.id, state, fullName, workflowInfo.branch);
    }
    state.worker = { name: workerName };
    await saveState(state);

    info('5/7', '把部署凭据加密写入 fork 的 GitHub Actions Secrets……');
    await enableRepositoryActions(api, fullName);
    // 上游同时存在 img_url(KV) 与 img_d1 时优先使用 KV；切换后端时必须删除旧 Secret，避免 bindings 并存。
    await deleteGitHubSecret(api, fullName, args.backend === 'kv' ? 'D1_DATABASE_ID' : 'KV_NAMESPACE_ID');
    await uploadSecrets(api, fullName, secretEntries);

    info('6/7', '触发并等待 GitHub Actions 部署（通常 1–5 分钟）……');
    const dispatched = await dispatchDeployment(api, fullName, workflowInfo.branch, workerName);
    state.run = { id: dispatched.id, url: dispatched.html_url, status: dispatched.status || 'dispatched', conclusion: '', startedAt: dispatched.created_at, backend: args.backend };
    await saveState(state);
    log(`已触发运行 #${state.run.id}：${state.run.url}`);
    const completed = await waitForWorkflow(api, fullName, dispatched, state, waitTimeoutMs, pollMs);
    log(`GitHub Actions 部署成功：${completed.html_url}`);

    info('7/7', '核对 workers.dev 访问地址……');
    await printCompletion({ state, workerName, cf, accountId, args, fullName, workflowInfo });
  } catch (error) {
    printError(error, secretsForRedaction);
    process.exitCode = 1;
  }
}

async function printCompletion({ state, workerName, cf, accountId, args, fullName, workflowInfo }) {
  let subdomain = state.cloudflare?.subdomain || await getWorkersSubdomain(cf, accountId);
  if (subdomain) {
    state.cloudflare ||= { accountId };
    state.cloudflare.subdomain = subdomain;
  }
  let workerUrl = state.worker?.url || (subdomain ? `https://${workerName}.${subdomain}.workers.dev` : '');
  let verified = null;
  if (workerUrl) {
    log(`正在验证 ${workerUrl} ……`);
    verified = await verifyWorkerUrl(workerUrl);
  }
  state.worker = { name: workerName, url: workerUrl || '', verified: verified?.ok || false };
  state.backend = args.backend;
  state.completedAt = isoNow();
  await saveState(state);

  log('');
  log('==============================================');
  log('  CloudFlare-ImgBed 已部署完成');
  log('==============================================');
  if (workerUrl && verified?.ok) log(`图床地址：${workerUrl}  （已可访问，HTTP ${verified.status}）`);
  else if (workerUrl) log(`图床地址：${workerUrl}  （暂时未验证通过：${verified?.detail || '无响应'}，workers.dev 首次生效可能需要几分钟）`);
  else log('图床地址：无法自动读取 workers.dev 子域。请到 Cloudflare 控制台 → Workers & Pages → 对应 Worker 查看访问地址。');
  if (workerUrl) log(`管理后台入口：${workerUrl}/adminLogin`);
  else log('管理后台入口：<图床地址>/adminLogin');
  log(`GitHub Actions 运行：${state.run?.url || `https://github.com/${fullName}/actions`}`);
  log(`数据库后端：${args.backend.toUpperCase()}，资源 ID：${(args.backend === 'kv' ? state.resources?.kv?.id : state.resources?.d1?.id) || '未知'}`);
  log(`非敏感进度文件：${stateFile()}`);
  log('');
  log('下一步（首次使用请立刻做）：');
  log('  1. 打开上面的管理后台入口 /adminLogin。首次且尚未配置管理员时，后端允许任意临时账号密码登录；');
  log('     输入一组临时值（例如 admin / admin）进入，然后立刻到 /systemConfig 设置真正的管理员用户名和密码。');
  log('  2. 在后台配置一个实际的文件存储渠道（上传设置/存储渠道，例如 HuggingFace、S3、R2 等）；');
  log('     KV/D1 只保存文件索引元数据，不保存图片二进制本身。');
  log('  3. 打开图床首页上传一张小图片验证。');
  if (!workerUrl || !verified?.ok) {
    log('');
    log('访问地址尚未验证通过：请查看 Cloudflare Workers 是否已生成workers.dev 地址，并确认账号已启用 workers.dev。');
    log('若你使用自定义域，请在 Cloudflare 控制台把域名绑定到该 Worker；本脚本不修改 DNS。');
  }
  log('');
  log('凭据没有写入本机进度文件。若不再需要当前 Cloudflare API Token，可在部署成功后轮换/撤销。');
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);
if (invokedDirectly) {
  main().catch((error) => { printError(error); process.exitCode = 1; });
}

export { blake2b, sealBox, splitSqlStatements, validateWorkerName, validateBackend, parseArgs, nacl };
