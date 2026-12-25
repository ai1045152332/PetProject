// 地图与云开发配置
module.exports = {
  // 腾讯位置服务 Key：请到 https://lbs.qq.com/ 控制台创建应用并添加 Key（勾选 WebServiceAPI / SDK），
  // 然后把下面占位字符串替换为真实 Key；前端 Key 需配置 Referer 白名单，商用需后端代理鉴权。
  TMAP_SUBKEY: 'Please apply for your own key at Tencent Location Service Open Platform and replace this placeholder',

  // 云开发：首版关闭，本地存档跑通流程；开启后需在小程序端 wx.cloud.init 并部署云函数
  CLOUD_ENABLED: false,
  CLOUD_ENV: 'your-cloud-env-id'
};
