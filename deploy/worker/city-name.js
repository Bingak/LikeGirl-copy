// Cloudflare edge geo reports city names in English/pinyin (e.g. "Handan").
// The site is Chinese, so map the common Chinese cities back to Chinese before
// storing them on message records or returning them to the weather widgets.
// Unknown values (including overseas cities) are returned unchanged.
const CITY = Object.freeze({
  // Municipalities
  beijing: '北京市', tianjin: '天津市', shanghai: '上海市', chongqing: '重庆市',
  // Hebei
  shijiazhuang: '石家庄市', tangshan: '唐山市', qinhuangdao: '秦皇岛市', handan: '邯郸市',
  xingtai: '邢台市', baoding: '保定市', zhangjiakou: '张家口市', chengde: '承德市',
  cangzhou: '沧州市', langfang: '廊坊市', hengshui: '衡水市',
  // Shanxi
  taiyuan: '太原市', datong: '大同市', yangquan: '阳泉市', changzhi: '长治市',
  jincheng: '晋城市', shuozhou: '朔州市', jinzhong: '晋中市', yuncheng: '运城市',
  xinzhou: '忻州市', linfen: '临汾市', luliang: '吕梁市',
  // Inner Mongolia
  huhehaote: '呼和浩特市', hohhot: '呼和浩特市', baotou: '包头市',
  // Northeast
  shenyang: '沈阳市', dalian: '大连市', anshan: '鞍山市', fushun: '抚顺市',
  changchun: '长春市', jilin: '吉林市', haerbin: '哈尔滨市', harbin: '哈尔滨市',
  // East
  nanjing: '南京市', wuxi: '无锡市', xuzhou: '徐州市', changzhou: '常州市',
  suzhou: '苏州市', nantong: '南通市', yangzhou: '扬州市', zhenjiang: '镇江市',
  hangzhou: '杭州市', ningbo: '宁波市', wenzhou: '温州市', jiaxing: '嘉兴市',
  hefei: '合肥市', wuhu: '芜湖市', fuzhou: '福州市', xiamen: '厦门市',
  quanzhou: '泉州市', putian: '莆田市', nanchang: '南昌市', jiujiang: '九江市',
  jinan: '济南市', qingdao: '青岛市', zibo: '淄博市', yantai: '烟台市',
  weifang: '潍坊市', jining: '济宁市', taian: '泰安市', weihai: '威海市',
  // Central
  zhengzhou: '郑州市', kaifeng: '开封市', luoyang: '洛阳市', pingdingshan: '平顶山市',
  anyang: '安阳市', xinxiang: '新乡市', jiaozuo: '焦作市', xuchang: '许昌市',
  nanyang: '南阳市', shangqiu: '商丘市', xinyang: '信阳市', zhumadian: '驻马店市',
  wuhan: '武汉市', yichang: '宜昌市', xiangyang: '襄阳市', changsha: '长沙市',
  zhuzhou: '株洲市', xiangtan: '湘潭市', hengyang: '衡阳市',
  // South
  guangzhou: '广州市', shenzhen: '深圳市', dongguan: '东莞市', foshan: '佛山市',
  zhuhai: '珠海市', zhongshan: '中山市', huizhou: '惠州市', shantou: '汕头市',
  zhanjiang: '湛江市', nanning: '南宁市', liuzhou: '柳州市', haikou: '海口市',
  sanya: '三亚市',
  // Southwest
  chengdu: '成都市', mianyang: '绵阳市', deyang: '德阳市', guiyang: '贵阳市',
  kunming: '昆明市', qujing: '曲靖市', lhasa: '拉萨市',
  // Northwest
  xian: '西安市', xianyang: '咸阳市', baoji: '宝鸡市', lanzhou: '兰州市',
  xining: '西宁市', yinchuan: '银川市', urumqi: '乌鲁木齐市',
  // Hong Kong / Macao / Taiwan
  xianggang: '香港特别行政区', hongkong: '香港特别行政区',
  aomen: '澳门特别行政区', macau: '澳门特别行政区',
  taibei: '台北市', taipei: '台北市', gaoxiong: '高雄市', kaohsiung: '高雄市',
});

const CJK = /[\u3400-\u9fff]/;
const SUFFIX = /\s+(city|shi|municipality|prefecture|sheng|province)$/i;

// Return the Chinese name for a Cloudflare-style city string, or the original
// value when it's already Chinese or not in the map.
export function chineseCityName(value) {
  const raw = String(value == null ? '' : value).trim();
  if (!raw) return '';
  if (CJK.test(raw)) return raw;
  const key = raw.replace(/,.*$/, '').replace(SUFFIX, '').replace(/[^a-z0-9]/gi, '').toLowerCase();
  return CITY[key] || raw;
}
