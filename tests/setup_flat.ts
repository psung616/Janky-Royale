/**
 * 테스트 공통 준비 (RC-090): 지형 높낮이(features.terrain)를 끈 평지에서 규칙을 시험한다.
 * 게임은 지형을 켜고 돌지만, 대부분의 테스트는 '평지에서 몇 m' 같은 고정 위치로 규칙을 확인한다.
 * 지형을 켠 동작은 terrain.test.ts·vehicle.test.ts 가 스위치를 직접 켜서 따로 시험한다.
 */
import { DATA } from '../src/core/data.ts';

DATA.match.features = { ...DATA.match.features, terrain: false };
