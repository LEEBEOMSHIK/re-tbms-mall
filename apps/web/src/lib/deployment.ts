export function productionDeployment() {
  return process.env.MALL_DEPLOYMENT === 'production';
}
