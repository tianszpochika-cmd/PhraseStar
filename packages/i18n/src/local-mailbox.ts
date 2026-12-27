const zh={
  title:'本机邮箱验证', hint:'仅供合成账号测试。请在本机 Mailpit 查看八位验证码，十分钟内有效。验证结果不会改变登录方式或学习权限。',
  send:'发送验证码', confirm:'验证邮箱', retry:'重试原请求', refresh:'刷新状态', code:'八位验证码',
  LOADING:'正在查询邮箱状态…', NOT_STARTED:'邮箱尚未验证。', SENT:'验证码已发送。', REJECTED:'验证码有误，请重新核对。',
  EXPIRED:'验证码已过期，请重新获取。', LOCKED:'尝试次数过多，请等本次验证码过期后重新获取。',
  VERIFIED:'邮箱已验证。', ALREADY_USED:'此验证码已使用，请刷新查看验证结果。', RATE_LIMITED:'请求较频繁，请稍后再试。',
  OFFLINE:'无法确认处理结果，请重试。', FORBIDDEN:'当前账号无权验证本机邮箱。', SIGNED_OUT:'登录已失效，请重新登录。',
  CONFLICT:'验证状态已改变，请刷新重试。', INVALID:'请输入八位数字。',
}
const en:typeof zh={
  title:'Verify test email',hint:'For synthetic accounts only. Find the eight-digit code in local Mailpit. It expires in ten minutes. Verification does not change sign-in or learning permissions.',
  send:'Send code',confirm:'Verify email',retry:'Retry request',refresh:'Refresh status',code:'Eight-digit code',
  LOADING:'Checking email…',NOT_STARTED:'Email has not been verified.',SENT:'Code sent.',REJECTED:'This code did not match. Check the message.',
  EXPIRED:'Code expired. Request a new one.',LOCKED:'Too many attempts. Wait for the code to expire and request a new one.',
  VERIFIED:'Email verified.',ALREADY_USED:'Code already used. Refresh for the current status.',RATE_LIMITED:'Please wait before trying again.',
  OFFLINE:'Could not confirm the outcome. Try again.',FORBIDDEN:'This account cannot verify a local email.',SIGNED_OUT:'Please sign in again.',
  CONFLICT:'Verification changed. Refresh the status.',INVALID:'Enter eight digits.',
}
export const mailboxText=(locale:string)=>locale.startsWith('zh')?zh:en
