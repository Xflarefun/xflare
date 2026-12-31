import { Link } from 'react-router-dom';
import { IconArrowLeft, IconRocket, IconHome } from '../components/Icons.jsx';

export default function NotFound() {
  return (
    <div className="container">
      <div className="page-404">
        <h1>404</h1>
        <h2 style={{ fontSize: 24, letterSpacing: '-0.03em', marginBottom: 4 }}>这个页面没有在链上找到</h2>
        <p>你访问的地址不存在、已被迁移，或者从未被部署过。回到发射台看看正在发生什么。</p>
        <div className="row row-wrap" style={{ justifyContent: 'center' }}>
          <Link to="/" className="btn btn-primary btn-lg">
            <IconHome size={17} /> 返回发射台
          </Link>
          <Link to="/launch" className="btn btn-outline btn-lg">
            <IconRocket size={17} /> 发射新代币
          </Link>
        </div>
        <div style={{ marginTop: 22 }}>
          <Link to="/docs" className="link-more">
            <IconArrowLeft size={14} /> 阅读开发文档
          </Link>
        </div>
      </div>
    </div>
  );
}
