/**
 * @file evoting-firebase.service.js
 * @description บริการเชื่อมต่อ Firebase Auth, Firestore และ Storage สำหรับระบบ e-Voting
 */

import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.8.1/firebase-app.js';
import { getAuth } from 'https://www.gstatic.com/firebasejs/10.8.1/firebase-auth.js';
import {
  initializeFirestore,
  memoryLocalCache
} from 'https://www.gstatic.com/firebasejs/10.8.1/firebase-firestore.js';
import { getStorage } from 'https://www.gstatic.com/firebasejs/10.8.1/firebase-storage.js';

const firebaseConfig = Object.freeze({
  apiKey: 'AIzaSyDg6LnmXjvARHw8yCMwREirjfVQ2vQrXEg',
  authDomain: 'sc-e-voting.firebaseapp.com',
  projectId: 'sc-e-voting',
  storageBucket: 'sc-e-voting.firebasestorage.app',
  messagingSenderId: '206037022201',
  appId: '1:206037022201:web:7f51638d387a2d03323928'
});

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
// ใช้ memoryLocalCache เพื่อไม่ให้ข้อมูลการเลือกตั้งตกค้างใน IndexedDB บนเครื่องคอมพิวเตอร์สาธารณะ
const db = initializeFirestore(app, {
  localCache: memoryLocalCache()
});
const storage = getStorage(app);

export const EVOTING_CONSTANTS = Object.freeze({
  ADMIN_EMAIL: 'studentcouncil@mst.ac.th',
  ADMIN_EMAILS: Object.freeze(['studentcouncil@mst.ac.th']),
  ALLOWED_DOMAIN: 'mst.ac.th',
  EVOTING_LIFF_ID: '2008923798-hd6mzZd8',
  VOTER_SESSION_KEY: 'mst_voter_profile'
});

/**
 * แปลข้อความ Error จาก Firebase เป็นข้อความภาษาไทยที่เป็นมิตรและไม่เปิดเผยโครงสร้างระบบ
 * @param {Error|Object} error
 * @returns {string}
 */
export function translateFirebaseError(error) {
  const errorCode = String(error?.code || error?.message || '');
  if (errorCode.includes('network-request-failed')) {
    return 'การเชื่อมต่ออินเทอร์เน็ตมีปัญหา กรุณาตรวจสอบสัญญาณเน็ตของคุณ';
  }
  if (errorCode.includes('popup-closed-by-user')) {
    return 'คุณปิดหน้าต่างล็อกอินก่อนทำรายการสำเร็จ';
  }
  if (errorCode.includes('popup-blocked')) {
    return 'เบราว์เซอร์บล็อกหน้าต่างป๊อปอัป กรุณาอนุญาตให้แสดงป๊อปอัปก่อน';
  }
  if (errorCode.includes('unauthorized-domain')) {
    return 'เว็บไซต์นี้ยังไม่ได้รับอนุญาตให้ใช้ระบบล็อกอิน';
  }
  if (errorCode.includes('permission-denied')) {
    return 'คุณไม่มีสิทธิ์เข้าถึงหรือแก้ไขข้อมูลนี้ (Permission Denied)';
  }
  if (errorCode.includes('unavailable')) {
    return 'ไม่สามารถเชื่อมต่อฐานข้อมูลได้ในขณะนี้';
  }
  if (errorCode.includes('quota-exceeded')) {
    return 'ระบบโควตาเต็ม กรุณาติดต่อผู้ดูแลระบบ';
  }
  if (errorCode.includes('not-found')) {
    return 'ไม่พบข้อมูลที่ต้องการในระบบ';
  }
  if (errorCode.includes('wrong-password') || errorCode.includes('invalid-credential')) {
    return 'ข้อมูลการเข้าสู่ระบบไม่ถูกต้อง';
  }
  return 'เกิดข้อผิดพลาดในการเชื่อมต่อระบบ กรุณาลองใหม่อีกครั้ง';
}

export { auth, db, storage };